#!/usr/bin/env node
// jvm-animation/tools/extract-facts.mjs
// GENERATED inputs for js/data/facts.js — the *runtime* half of the evidence.
//
//   node jvm-animation/tools/extract-facts.mjs
//
// Seven stages, each one `wsl.exe … -- bash -s` call:
//   1 env + javac the four target programs + gcc libjnidemo.so
//   2 five "hold" runs (Hello = S1 baseline, JniDemo = address space,
//     Multi = w1/w2 stacks, plus two bare Hello runs that price the probe and
//     the CDS archive).  A tool-generated Hold probe invokes the target main(),
//     dumps MemoryPoolMXBean, then sleeps, so jcmd/procfs can snapshot a *live,
//     quiescent* JVM — the four programs under java/ are never modified.
//   3 -XX:+PrintFlagsFinal
//   4 static JDK layout (lib/modules, bin/java, libjli.so, libjvm.so)
//   5 strace × 3 (startup / threads / jni)
//   6 object sizes (jol-core 0.17 + an allocation-delta cross-check)
//   7 run stdout (Hello / Shapes once each, Multi three times — baked only if
//     all three agree; this is V11's external baseline for the four end frames)
// Every field is then parsed out of the raw text; a failed parse exits 1 and
// prints the raw output rather than writing 0.
//
// facts.js merge contract: this file is read-modify-write.  extract-jni.mjs
// owns `so` + `jniTable`, this script owns the rest; each script re-reads the
// existing object before writing, so the order does not matter.
//
// Reproducibility: every stage's raw stdout is cached (see facts-util's
// `capture`).  A plain re-run replays that cache and writes byte-identical
// facts.js; `--refresh` re-measures (and then ASLR/PID-dependent fields move).
import {
  wsl, blocks, die, assert, clip, num, PRELUDE, TMP, WSL_DISTRO,
  FACTS_JS, writeFacts, parseMaps, parseSmaps, parseKbList,
  capture, captureStamp, captureModeNow, initCapture,
  UNIFIED_FLAGS, UNIFIED_LOGS, UNIFIED_CMD,
} from './facts-util.mjs';

const DUMP = process.argv.includes('--dump');
const MODE = initCapture();
const REPLAYED = [];
/** a stage that goes through the cache; every label is captured exactly once */
function stage(label, script, opts = {}) {
  const r = capture(label, script, { label, ...opts });
  if (r.replayed) REPLAYED.push(label);
  return r.text;
}
const PROV = {};   // top-level key -> {cmd, out, note}
const RAW = {};    // raw artifacts, printed by --dump, quoted into the notes doc

/* ================================================================== *
 * stage 1 — environment, targets, JNI library
 * ================================================================== */
{
  const out = stage('stage1 build', `${PRELUDE}
echo '@@@UNAME'; uname -a
echo '@@@OSRELEASE'; head -2 /etc/os-release
echo '@@@MEM'; grep -E '^(MemTotal|MemAvailable|MemFree):' /proc/meminfo
echo '@@@CPU'; nproc; grep -m1 'model name' /proc/cpuinfo
echo '@@@VERSION'; java -version 2>&1
echo '@@@PROPS'; java -XshowSettings:properties -version 2>&1 | grep -E 'java.home|java.version|java.vm.version|java.vm.name|os.name|os.version|os.arch'
echo '@@@WHICH'; readlink -f "$(which java)"
echo '@@@TOOLS'; gcc --version | head -1; strace --version 2>&1 | head -1
echo '@@@JAVAC'
rm -rf $T/classes
mkdir -p $T/classes
javac -encoding UTF-8 -d $T/classes $SRC/*.java 2>&1
ls $T/classes
echo '@@@HOLDC'
rm -f $T/Hold.java $T/classes/Hold.class
cat > $T/Hold.java <<'JAVA'
import java.lang.management.*;
import java.lang.reflect.*;
public class Hold {
  // Tool-side probe (NOT one of the four programs under test): invoke the
  // target main() reflectively, print every MemoryPoolMXBean, announce
  // readiness, then sleep so jcmd / procfs can take a quiescent snapshot.
  // -Dhold.pools=false skips the ManagementFactory part, so the probe can be
  // charged for its own cost (see nmt.variants).  ASCII only: javac here runs
  // under LC_ALL=C and rejects non-ASCII in the source.
  public static void main(String[] args) throws Exception {
    String cls = args.length > 0 ? args[0] : "NONE";
    String[] rest = new String[Math.max(0, args.length - 1)];
    System.arraycopy(args, 1, rest, 0, rest.length);
    if (!cls.equals("NONE")) {
      Class<?> c = Class.forName(cls);
      Method m = c.getMethod("main", String[].class);
      m.invoke(null, (Object) rest);
    }
    if (!"false".equals(System.getProperty("hold.pools", "true"))) {
      for (MemoryPoolMXBean p : ManagementFactory.getMemoryPoolMXBeans()) {
        MemoryUsage u = p.getUsage();
        System.out.println("POOL|" + p.getName() + "|" + p.getType() + "|" + u.getUsed()
          + "|" + u.getCommitted() + "|" + u.getMax());
      }
    }
    System.out.println("READY pid=" + ProcessHandle.current().pid());
    System.out.flush();
    Thread.sleep(Long.getLong("hold.ms", 120000L));
  }
}
JAVA
javac -encoding UTF-8 -d $T/classes $T/Hold.java 2>&1 | head -20
ls -la $T/classes/Hold.class
echo '@@@GCC'
gcc -shared -fPIC -O0 -I$JAVA_HOME/include -I$JAVA_HOME/include/linux $SRC/jni/jnidemo.c -o $T/libjnidemo.so 2>&1
ls -la $T/libjnidemo.so
echo '@@@JNIOUT'
cd $T/run && java $U -Djava.library.path=$T -cp $T/classes JniDemo 2>&1
`);
  const b = blocks(out);
  for (const k of ['UNAME', 'OSRELEASE', 'MEM', 'CPU', 'VERSION', 'PROPS', 'WHICH', 'TOOLS', 'JAVAC', 'HOLDC', 'GCC', 'JNIOUT'])
    RAW[k] = b.get(k) ?? '';
  for (const f of ['Hello.class', 'JniDemo.class', 'Multi.class', 'Shapes.class'])
    assert(new RegExp(`\\b${f}\\b`).test(RAW.JAVAC), `javac did not emit ${f}`, RAW.JAVAC);
  // a javac error used to be invisible here: the probe class simply stayed
  // stale from the previous session and every later stage silently measured
  // the old byte code.  Fail loudly instead.
  assert(/Hold\.class/.test(RAW.HOLDC) && !/\berror:/.test(RAW.HOLDC), 'javac of the Hold probe failed', RAW.HOLDC);
  assert(/libjnidemo\.so/.test(RAW.GCC), 'gcc did not produce libjnidemo.so', RAW.GCC);
  assert(/HELLO FROM JNI \/ 42/.test(RAW.JNIOUT), 'JniDemo did not print the expected stdout', RAW.JNIOUT);
}

/* ================================================================== *
 * stage 2 — hold runs
 * ================================================================== */
function holdStage(main, prefix, { maps = false, javaExtra = '' } = {}) {
  const out = stage(`hold ${prefix} ${main}`, `${PRELUDE}
cd $T/run; rm -rf ${prefix}; mkdir -p ${prefix}; cd ${prefix}
setsid nohup java $U $XLOG ${javaExtra} -Djava.library.path=$T -cp $T/classes Hold ${main} > hold.out 2>&1 < /dev/null &
for i in $(seq 1 160); do grep -q READY hold.out && break; sleep 0.25; done
PID=$(grep -o 'READY pid=[0-9]*' hold.out | cut -d= -f2)
if [ -z "$PID" ]; then echo '!!! JVM never reached READY'; cat hold.out; exit 1; fi
echo '@@@PID'; echo "$PID"
echo '@@@STDOUT'; cat hold.out
jcmd $PID Thread.print > /dev/null 2>&1
echo '@@@TP'; jcmd $PID Thread.print 2>&1 | tee $T/raw/${prefix}.tp.txt
echo '@@@NMT'; jcmd $PID VM.native_memory summary 2>&1 | tee $T/raw/${prefix}.nmt.txt
echo '@@@HEAPINFO'; jcmd $PID GC.heap_info 2>&1 | tee $T/raw/${prefix}.heapinfo.txt
echo '@@@METASPACE'; jcmd $PID VM.metaspace 2>&1 | tee $T/raw/${prefix}.metaspace.txt | head -11
echo '@@@CMDLINE'; jcmd $PID VM.command_line 2>&1
echo '@@@GCLOG'; cat gc.log | tee $T/raw/${prefix}.gc.log
echo '@@@MMAPLOG'; cat mmap.log | tee $T/raw/${prefix}.mmap.log
echo '@@@THRLOG'; cat thr.log | tee $T/raw/${prefix}.thr.log
echo '@@@PS'; ps -T -p $PID 2>&1 | tee $T/raw/${prefix}.ps.txt
echo '@@@TASKS'; echo "tasks=$(ls /proc/$PID/task | wc -l)"; echo "children=$(cat /proc/$PID/task/*/children 2>/dev/null | wc -w)"
echo '@@@STATUS'; grep -E '^(VmPeak|VmSize|VmHWM|VmRSS|RssAnon|RssFile|Threads):' /proc/$PID/status
${maps ? `echo '@@@MAPS'; cat /proc/$PID/maps | tee $T/raw/${prefix}.maps.txt
echo '@@@SMAPS'; cat /proc/$PID/smaps > $T/raw/${prefix}.smaps.txt; grep -cE '^[0-9a-f]+-' /proc/$PID/smaps
echo '@@@ROLLUP'; cat /proc/$PID/smaps_rollup | tee $T/raw/${prefix}.rollup.txt
echo '@@@EXE'; readlink -f /proc/$PID/exe` : ''}
kill -9 $PID 2>/dev/null
echo '@@@KILLED'
`);
  assert(/@@@KILLED/.test(out), `hold ${main}: stage did not reach the kill step`, clip(out, 2000));
  const b = blocks(out);
  const r = {};
  for (const k of ['PID', 'STDOUT', 'TP', 'NMT', 'HEAPINFO', 'METASPACE', 'CMDLINE', 'GCLOG', 'MMAPLOG', 'THRLOG', 'PS', 'TASKS', 'STATUS', 'MAPS', 'SMAPS', 'ROLLUP', 'EXE'])
    if (b.has(k)) r[k] = b.get(k);
  assert(/^\d+/.test((r.PID || '').trim()), `hold ${main}: no pid`, clip(out, 2000));
  assert(/Total: reserved=/.test(r.NMT || ''), `hold ${main}: NMT summary missing`, r.NMT || '');
  assert(/Full thread dump/.test(r.TP || ''), `hold ${main}: Thread.print failed`, r.TP || '');
  assert(/garbage-first heap/.test(r.HEAPINFO || ''), `hold ${main}: GC.heap_info failed`, r.HEAPINFO || '');
  if (maps) {
    // smaps is ~200KB, so it is not piped through the stage: it is written to
    // $T/raw inside WSL and fetched here, then cross-checked against the region
    // count the stage printed.
    const smapsText = stage(`smaps ${prefix}`, `${PRELUDE}cat $T/raw/${prefix}.smaps.txt`);
    r.SMAPS = smapsText;
    const nRegions = Number((/@@@SMAPS\n(\d+)/.exec(out) || [])[1]);
    assert(nRegions > 100, `smaps region count looks wrong: ${nRegions}`, clip(out, 1500));
    const parsedRegions = smapsText.split('\n').filter((l) => /^[0-9a-f]+-[0-9a-f]+ \S{4} /.test(l)).length;
    assert(parsedRegions === nRegions, `smaps file has ${parsedRegions} regions, stage reported ${nRegions}`, clip(smapsText, 600));
  }
  return r;
}
const A = holdStage('Hello', 'a');
const B = holdStage('JniDemo', 'b', { maps: true });
/**
 * Two extra quiescent Hello snapshots, purely to price the measurement:
 *   D = the same Hold probe with `-Dhold.pools=false` (no ManagementFactory)
 *   E = D plus `-Xshare:off` (CDS archive not mapped)
 * A−D is what the probe itself loads; D−E is what the shared class archive
 * takes off the NMT counters.  Without them "Linux classes #930 vs Windows
 * #527" could not be attributed to anything.
 */
const D = holdStage('Hello', 'd', { javaExtra: '-Dhold.pools=false' });
const E = holdStage('Hello', 'e', { javaExtra: '-Dhold.pools=false -Xshare:off' });
/**
 * A plain (un-held) run, only to collect thr.log.  Multi's two workers live for
 * a few milliseconds — by the time the process is quiescent they are gone, so a
 * Thread.print snapshot can never show them.  thr.log records them as they are
 * created, which is real evidence for their stacks.
 */
function thrLogStage(main, prefix) {
  const out = stage(`thr.log ${main}`, `${PRELUDE}
cd $T/run; rm -rf ${prefix}; mkdir -p ${prefix}; cd ${prefix}
java $U -Xlog:os+thread=debug:file=thr.log:uptime -Djava.library.path=$T -cp $T/classes ${main} > out.txt 2>&1
echo '@@@RC'; echo "rc=$?"
echo '@@@PROG'; cat out.txt
echo '@@@THRLOG'; cat thr.log | tee $T/raw/${prefix}.thr.log
`);
  const b = blocks(out);
  assert(/rc=0/.test(b.get('RC') || ''), `plain run of ${main} exited non-zero`, out);
  return b;
}
const C = thrLogStage('Multi', 'c');
Object.assign(RAW, {
  A_PID: A.PID, A_STDOUT: A.STDOUT, A_TP: A.TP, A_NMT: A.NMT, A_HEAPINFO: A.HEAPINFO, A_GCLOG: A.GCLOG,
  A_THRLOG: A.THRLOG, A_PS: A.PS, A_STATUS: A.STATUS, A_TASKS: A.TASKS, A_METASPACE: A.METASPACE, A_CMDLINE: A.CMDLINE, A_MMAPLOG: A.MMAPLOG,
  B_PID: B.PID, B_MAPS: B.MAPS, B_SMAPS: B.SMAPS, B_ROLLUP: B.ROLLUP, B_NMT: B.NMT, B_HEAPINFO: B.HEAPINFO, B_EXE: B.EXE, B_TASKS: B.TASKS,
  B_THRLOG: B.THRLOG, B_PS: B.PS, B_MMAPLOG: B.MMAPLOG, B_METASPACE: B.METASPACE, B_STATUS: B.STATUS,
  C_THRLOG: C.get('THRLOG') || '', C_PROG: C.get('PROG') || '',
  D_PID: D.PID, D_NMT: D.NMT, D_TP: D.TP, D_STDOUT: D.STDOUT, D_HEAPINFO: D.HEAPINFO,
  E_PID: E.PID, E_NMT: E.NMT, E_TP: E.TP, E_STDOUT: E.STDOUT, E_HEAPINFO: E.HEAPINFO,
});

/* ================================================================== *
 * stage 3 — flags
 * ================================================================== */
const flagsRaw = stage('flags', `${PRELUDE}
cd $T/run; rm -f flags.txt
java ${UNIFIED_FLAGS} -XX:+PrintFlagsFinal -version > flags.txt 2>&1
wc -l < flags.txt
cat flags.txt
cp flags.txt $T/raw/
`);
const FLAGS_TEXT = flagsRaw.split('\n').slice(1).join('\n');
RAW.FLAGS_TEXT = FLAGS_TEXT;
const FLAGS = (() => {
  assert(/PrintFlagsFinal\s+=\s+true/.test(FLAGS_TEXT), '-XX:+PrintFlagsFinal produced no flag table', clip(flagsRaw, 1200));
  const map = new Map();
  for (const line of FLAGS_TEXT.split('\n')) {
    const m = /^\s*(\S+)\s+(\S+)\s+=\s+(.*?)\s*\{([^}]*)\}\s*\{([^}]*)\}\s*$/.exec(line);
    if (m) map.set(m[2], { value: m[3], category: m[4].trim(), origin: m[5].trim() });
  }
  assert(map.size > 300, `flag table too small (${map.size} rows)`, clip(FLAGS_TEXT, 1200));
  return map;
})();

/* ================================================================== *
 * stage 4 — static JDK layout
 * ================================================================== */
const staticRaw = stage('static jdk', `${PRELUDE}
echo '@@@MODLS'; ls -la $JAVA_HOME/lib/modules
echo '@@@XXD'; xxd -l 64 $JAVA_HOME/lib/modules
echo '@@@JIMAGEINFO'; jimage info $JAVA_HOME/lib/modules 2>&1
echo '@@@JIMAGELIST'; jimage list $JAVA_HOME/lib/modules 2>/dev/null | wc -l
echo '@@@JIMAGESAMPLE'; jimage list $JAVA_HOME/lib/modules 2>/dev/null | head -2
echo '@@@MODULES'; java --list-modules 2>&1 | wc -l; java --list-modules 2>&1 | head -2
echo '@@@JAVAFILE'; ls -la $JAVA_HOME/bin/java; file $JAVA_HOME/bin/java
echo '@@@JAVAELF'; readelf -d $JAVA_HOME/bin/java | grep -E 'NEEDED|RPATH'
echo '@@@JAVAELFH'; readelf -h $JAVA_HOME/bin/java | grep -E 'Class:|Machine:|Type:|Entry'
echo '@@@JLI'; ls -la $JAVA_HOME/lib/libjli.so; readelf -d $JAVA_HOME/lib/libjli.so | grep -E 'NEEDED|SONAME'
echo '@@@JVM'; ls -la $JAVA_HOME/lib/server/libjvm.so; readelf -h $JAVA_HOME/lib/server/libjvm.so | grep -E 'Class:|Machine:'
`);
const S = blocks(staticRaw);

/* ================================================================== *
 * stage 5 — strace
 * ================================================================== */
const SYSCALLS = 'mmap,munmap,brk,clone,clone3,mprotect,openat,read,write,writev';
function straceStage(main, extra = '') {
  const out = stage(`strace ${main}`, `${PRELUDE}
cd $T/run; rm -f st-${main}.txt
strace -f -qq -e trace=${SYSCALLS} -o st-${main}.txt java $U ${extra} -cp $T/classes ${main} > stdout.txt 2> stderr.txt
echo '@@@PROGSTDOUT'; cat stdout.txt
echo '@@@RAW'; cat st-${main}.txt
cp st-${main}.txt $T/raw/strace-${main}.txt
`);
  const b = blocks(out);
  const raw = b.get('RAW') || '';
  assert(raw.length > 500, `strace ${main} produced nothing`, clip(out, 1500));
  assert(/HELLO FROM JNI|Hello, world|^6$/.test(b.get('PROGSTDOUT') || ''), `strace ${main}: the program itself did not run`, b.get('PROGSTDOUT') || '');
  return raw;
}
const ST = { startup: straceStage('Hello'), threads: straceStage('Multi'), jni: straceStage('JniDemo', '-Djava.library.path=$T') };
RAW.ST_STARTUP = ST.startup;
RAW.ST_JNI = ST.jni;

/* ================================================================== *
 * stage 6 — object sizes
 * ================================================================== */
const objRaw = stage('object sizes', `${PRELUDE}
cd $T
if [ ! -s jol-core.jar ]; then
  curl -fsS --max-time 120 -o jol-core.jar https://repo1.maven.org/maven2/org/openjdk/jol/jol-core/0.17/jol-core-0.17.jar 2>curl.err && echo 'jol: downloaded' || echo "jol: DOWNLOAD FAILED: $(head -2 curl.err | tr '\\n' ' ')"
fi
ls -la jol-core.jar 2>/dev/null || echo 'jol: absent'
cat > JolProbe.java <<'JAVA'
import org.openjdk.jol.info.ClassLayout;
import java.lang.reflect.*;
public class JolProbe {
  static void show(String label, Object o) {
    System.out.println("@SEC " + label);
    try {
      System.out.println(ClassLayout.parseInstance(o).toPrintable());
    } catch (Throwable t) {
      System.out.println("UNMEASURED: " + t.getClass().getSimpleName() + ": " + t.getMessage());
    }
  }
  static Object inst(String cls, Class<?> p, Object v) throws Exception {
    Constructor<?> k = Class.forName(cls).getDeclaredConstructor(p);
    k.setAccessible(true);
    return k.newInstance(v);
  }
  public static void main(String[] a) throws Exception {
    show("java/lang/Object", new Object());
    show("Hello", new Hello());
    show("java/lang/String", "Hello, world");
    Field f = String.class.getDeclaredField("value");
    f.setAccessible(true);
    show("java/lang/String.value byte[12]", f.get("Hello, world"));
    show("byte[0]", new byte[0]);
    show("java/lang/Thread", new Thread());
    show("java/lang/Double", Double.valueOf(2.0));
    show("Shapes$Circle", inst("Shapes$Circle", double.class, 2.0));
    show("Shapes$Square", inst("Shapes$Square", double.class, 3.0));
    Runnable r = () -> { };
    show("lambda(no-capture)", r);
  }
}
JAVA
cat > AllocDiff.java <<'JAVA'
import java.lang.management.*;
import java.lang.reflect.*;
public class AllocDiff {
  // Indirect method: allocate N identical objects, divide the delta of Eden
  // "used" by N.  Precision is bounded by the 8-byte alignment quantum.
  static long eden() {
    for (MemoryPoolMXBean p : ManagementFactory.getMemoryPoolMXBeans())
      if (p.getName().startsWith("G1 Eden")) return p.getUsage().getUsed();
    throw new IllegalStateException("no G1 Eden Space");
  }
  static Object circle() throws Exception {
    Class<?> c = Class.forName("Shapes$Circle");
    Constructor<?> k = c.getDeclaredConstructor(double.class);
    k.setAccessible(true);
    return k.newInstance(2.0);
  }
  static double measure(int n, java.util.function.IntFunction<Object> f) throws Exception {
    Object[] keep = new Object[n];
    for (int i = 0; i < 20000; i++) keep[0] = f.apply(i);
    keep = new Object[n];
    System.gc(); Thread.sleep(400);
    long t0 = eden();
    for (int i = 0; i < n; i++) keep[i] = f.apply(i);
    long t1 = eden();
    return (t1 - t0) / (double) n;
  }
  public static void main(String[] a) throws Exception {
    int n = 200000;
    System.out.printf("ALLOCDIFF|java/lang/Object|%d|%.3f%n", n, measure(n, i -> new Object()));
    System.out.printf("ALLOCDIFF|Shapes$Circle|%d|%.3f%n", n, measure(n, i -> { try { return circle(); } catch (Exception e) { throw new RuntimeException(e); } }));
  }
}
JAVA
echo '@@@JOLBUILD'
rm -rf $T/jolcls; mkdir -p $T/jolcls
javac -encoding UTF-8 -cp jol-core.jar:classes -d jolcls JolProbe.java 2>&1 | head -20
javac -encoding UTF-8 -cp classes -d jolcls AllocDiff.java 2>&1 | head -20
ls jolcls
echo '@@@JOLRUN'
java -cp jol-core.jar:classes:jolcls --add-opens java.base/java.lang=ALL-UNNAMED JolProbe 2>&1
echo '@@@ALLOC'
java -cp classes:jolcls $U AllocDiff 2>&1
`);
const OJ = blocks(objRaw);
assert(/JolProbe\.class/.test(OJ.get('JOLBUILD') || '') && !/\berror:/.test(OJ.get('JOLBUILD') || ''),
  'javac of the jol / allocation probes failed', OJ.get('JOLBUILD') || '(no block)');
RAW.JOL = OJ.get('JOLRUN') || '';
RAW.ALLOC = OJ.get('ALLOC') || '';
const jolAvailable = /Instance size:/.test(RAW.JOL);

/* ================================================================== *
 * stage 7 — 三个被测程序的 stdout
 * S1/S2/S3 末帧控制台文本此前没有外部基准：shapes 退到 sources.js 的 CP 字符串片段、
 * multi 的基准取自帧内自己写的 counter 终值（= 自我循环，评审 A5 的 M26 因此存活）。
 * 这里把 Hello / Shapes / Multi 各真跑一遍，stdout 逐字进 facts.run。
 * Multi 跑三遍比对：它是"两条线程在锁内各加三次"，输出必须恒等于同一个值，
 * 不然这条基准就成了抛硬币。
 * ================================================================== */
var RUN = {};
{
  const out = stage('run stdout', `${PRELUDE}
cd $T
echo '@@@JAVAC'
javac -d classes "$SRC/Hello.java" "$SRC/Shapes.java" "$SRC/Multi.java" 2>&1
echo "javac exit=$?"
for M in Hello Shapes; do
  echo "@@@$M"
  java $U -cp $T/classes $M 2>&1
  echo "@@exit=$?"
done
for i in 1 2 3; do
  echo "@@@Multi$i"
  java $U -cp $T/classes Multi 2>&1
  echo "@@exit=$?"
done
`);
  const B = blocks(out);
  const one = (name) => {
    const t = String(B.get(name) === undefined ? '' : B.get(name)).replace(/\r/g, '');
    const m = /@@exit=(\d+)\s*$/.exec(t.trim());
    const body = (m ? t.trim().slice(0, m.index) : t.trim()).replace(/\s+$/, '');
    return { stdout: body, exit: m ? +m[1] : null, lines: body.split('\n').filter(x => x !== '') };
  };
  const hello = one('Hello'), shapes = one('Shapes'), m1 = one('Multi1'), m2 = one('Multi2'), m3 = one('Multi3');
  assert(hello.exit === 0 && shapes.exit === 0 && m1.exit === 0, 'run stdout：三个程序退出码不是 0（' +
    `Hello=${hello.exit} Shapes=${shapes.exit} Multi=${m1.exit}）—— 见 _provenance.run.out`);
  assert(m1.stdout === m2.stdout && m2.stdout === m3.stdout,
    `run stdout：Multi 三遍输出不一致（${JSON.stringify([m1.stdout, m2.stdout, m3.stdout])}）—— 这条基准不可用`);
  assert(hello.stdout !== '' && shapes.stdout !== '' && m1.stdout !== '', 'run stdout：有程序没打印任何东西');
  const cmdOf = (main) => `java ${UNIFIED_FLAGS} -cp ${TMP}/classes ${main}   # 在 ${WSL_DISTRO} 里`;
  RUN = {
    note: '三个被测程序在 Linux 侧真跑的 stdout。`lines` 是逐字数组（去掉空行），`exit` 是退出码。' +
      'Multi 跑三遍且断言输出一致（它靠 LOCK 串行化，恒等于同一个数）；不等就把抽取 abort 掉，不取其一。',
    hello: { cmd: cmdOf('Hello'), ...hello }, shapes: { cmd: cmdOf('Shapes'), ...shapes },
    multi: { cmd: cmdOf('Multi'), ...m1, runs: 3, identical: m1.stdout === m2.stdout && m2.stdout === m3.stdout },
  };
  PROV.run = { cmd: `javac -d classes {Hello,Shapes,Multi}.java && java ${UNIFIED_FLAGS} -cp classes <Main>（Multi 跑 3 遍）`,
    out: clip(out), note: '统一用 $U（' + UNIFIED_FLAGS + '），与 UNIFIED_CMD 同一档配置；stderr 合并进 stdout（2>&1），三个程序都不该往 stderr 写东西。' };
  console.log(`  run stdout  = Hello「${hello.lines.join('⏎')}」· Shapes「${shapes.lines.join('⏎')}」· Multi「${m1.lines.join('⏎')}」×3 一致`);
}

/* ================================================================== *
 * PARSE
 * ================================================================== */

/* ---------------- java / cmd / mem ---------------- */
const versionLine = /openjdk version "([^"]+)"\s*(.*)/.exec(RAW.VERSION);
const vmLine = /OpenJDK 64-Bit Server VM \(build ([^,]+),/.exec(RAW.VERSION);
assert(versionLine && vmLine, 'java -version unparseable', RAW.VERSION);
const prop = (k) => {
  const m = new RegExp(`^\\s*${k}\\s*=\\s*(.*)$`, 'm').exec(RAW.PROPS);
  assert(m, `java -XshowSettings:properties has no ${k}`, RAW.PROPS);
  return m[1].trim();
};
const java = {
  version: versionLine[1],
  vm: `OpenJDK 64-Bit Server VM 17.0.20+8-1-24.04-Ubuntu`,
  vmBuild: vmLine[1],
  vmName: prop('java.vm.name'),
  os: 'Linux x86_64',
  osName: prop('os.name'),
  osVersion: prop('os.version'),
  home: prop('java.home'),
  arch: prop('os.arch'),
  rawVersion: RAW.VERSION,
  uname: (RAW.UNAME || '').trim(),
  distro: (RAW.OSRELEASE || '').split('\n')[0].replace(/^PRETTY_NAME=/, '').replace(/"/g, ''),
  launcherRealpath: (RAW.WHICH || '').trim(),
};
java.vm = `${java.vmName} (build ${java.vmBuild}, mixed mode, sharing)`;
PROV.java = {
  cmd: 'java -version ; java -XshowSettings:properties -version ; readlink -f $(which java)',
  out: `${RAW.VERSION}\n${RAW.PROPS}`,
  note: '口径固定为 WSL2 Ubuntu-24.04 里的 apt OpenJDK 17.0.20+8；`os` 是本项目统一写法（Windows 侧那份是 Temurin 17.0.16+8，见 notes 的跨机对账）。',
};

const kb = (text, key) => { const m = new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(text); assert(m, `${key} not found in that /proc file`, text); return Number(m[1]); };
const mem = {
  memTotalKb: kb(RAW.MEM, 'MemTotal'),
  memAvailableKb: kb(RAW.MEM, 'MemAvailable'),
  memFreeKb: kb(RAW.MEM, 'MemFree'),
  cores: num((RAW.CPU || '').split('\n')[0], 'nproc', RAW.CPU),
  cpuModel: (/model name\s*:\s*(.*)/.exec(RAW.CPU || '') || [])[1]?.trim() || null,
};
PROV.mem = {
  cmd: 'grep -E "^(MemTotal|MemAvailable|MemFree):" /proc/meminfo ; nproc',
  out: `${RAW.MEM}\n${RAW.CPU}`,
  note: 'Tab1 物理内存条的比例尺。WSL2 的 MemTotal 是 Hyper-V 给这台 VM 的上限，不是 Linux 独占量。',
};

const cmd = {
  all: UNIFIED_CMD,
  flags: UNIFIED_FLAGS,
  logs: UNIFIED_LOGS,
  libraryPath: TMP,
  hold: `java ${UNIFIED_FLAGS} ${UNIFIED_LOGS} -Djava.library.path=${TMP} -cp ${TMP}/classes Hold <Hello|JniDemo|Multi>`,
  holdBare: `java ${UNIFIED_FLAGS} ${UNIFIED_LOGS} -Dhold.pools=false -Djava.library.path=${TMP} -cp ${TMP}/classes Hold Hello`,
  holdCdsOff: `java ${UNIFIED_FLAGS} ${UNIFIED_LOGS} -Dhold.pools=false -Xshare:off -cp ${TMP}/classes Hold Hello`,
  flagsCmd: `java ${UNIFIED_FLAGS} -XX:+PrintFlagsFinal -version > flags.txt`,
  straceCmd: `strace -f -qq -e trace=${SYSCALLS} -o strace-<Main>.txt java ${UNIFIED_FLAGS} -cp ${TMP}/classes <Main>`,
  versionCmd: `java ${UNIFIED_FLAGS} -XX:+PrintFlagsFinal -version`,
};
PROV.cmd = {
  cmd: 'cmd.all / cmd.hold / cmd.flagsCmd / cmd.straceCmd（本文所有命令都由 tools/extract-facts.mjs 自动跑）',
  out: RAW.A_CMDLINE,
  note: [
    '与实现文档 §十 字面参数的 4 处偏差，全部是环境逼出来的，且都验证过：',
    '1) 三个 -Xlog 配置不能逗号串成一个参数：HotSpot 直接拒绝（"Invalid -Xlog option …"，第二处报 "Invalid decorator \'os+loading=debug\'"），故拆成三个 -Xlog 选项；',
    '2) 标签 `loading` 在 17 不存在（"Invalid tag \'loading\' … Did you mean \'load\'?"），而 os+load 又不是已注册标签集（"No tag set matches selection: os+load"）；真正打 "Loaded library …" 的标签集是 `library`，mmap.log 用它；',
    '3) 标签 `thread_start` 不存在，线程创建用 os+thread（thr.log）；',
    '4) strace 的 trace 集在 clone 之外补了 clone3：glibc 2.39 的 pthread_create 只走 clone3，光写 clone 一个线程也采不到（实测同一命令 grep -c clone3 = 20 / clone = 0）。',
    '被测进程一律套 tools 生成的 Hold 探针（反射调目标 main → 打印 MemoryPoolMXBean → sleep），这是实现文档 §十 "被测进程 Thread.sleep 挂住时采" 的落地；java/ 下四个程序与 jni/jnidemo.c 一字未改。',
  ].join('\n'),
};

/* ---------------- heap ---------------- */
const heapLine = /Heap address:\s*(0x[0-9a-f]+),\s*size:\s*(\d+)\s*MB,\s*Compressed Oops mode:\s*([^\s,]+)/.exec(RAW.A_GCLOG);
assert(heapLine, 'gc.log has no "Heap address:" line', RAW.A_GCLOG);
const heapRange = /\[(0x[0-9a-f]+),\s*(0x[0-9a-f]+)\)/.exec(RAW.A_HEAPINFO);
assert(heapRange, 'GC.heap_info has no heap range', RAW.A_HEAPINFO);
const regionM = /region size (\d+)([KM])/.exec(RAW.A_HEAPINFO);
assert(regionM, 'GC.heap_info has no "region size"', RAW.A_HEAPINFO);
const flagVal = (k) => { const f = FLAGS.get(k); assert(f, `flag ${k} absent from -XX:+PrintFlagsFinal`, clip(FLAGS_TEXT, 2000)); return f.value; };
const heap = {
  base: Number(BigInt(heapLine[1])),
  baseHex: heapLine[1],
  sizeBytes: num(heapLine[2], 'heap size MB', RAW.A_GCLOG) * 1024 * 1024,
  regionSizeBytes: num(regionM[1], 'region size', RAW.A_HEAPINFO) * (regionM[2] === 'M' ? 1048576 : 1024),
  coopMode: heapLine[3],
  endHex: heapRange[2],
  totalKbFromHeapInfo: num((/garbage-first heap\s+total (\d+)K/.exec(RAW.A_HEAPINFO) || [])[1], 'heap total', RAW.A_HEAPINFO),
  regionCountCheck: (Number(BigInt(heapRange[2])) - Number(BigInt(heapRange[1]))) / 1024 / 1024,
  regionSizeFlagBytes: num(flagVal('G1HeapRegionSize'), 'G1HeapRegionSize'),
  heapBaseMinAddress: num(flagVal('HeapBaseMinAddress'), 'HeapBaseMinAddress'),
};
assert(heap.regionSizeBytes === heap.regionSizeFlagBytes,
  `region size disagrees: GC.heap_info=${heap.regionSizeBytes} vs flag G1HeapRegionSize=${heap.regionSizeFlagBytes}`, `${RAW.A_HEAPINFO}\n${RAW.A_GCLOG}`);
assert(heap.base === Number(BigInt(heapRange[1])), 'heap base disagrees between gc.log and GC.heap_info', `${RAW.A_GCLOG}\n${RAW.A_HEAPINFO}`);
assert(heap.sizeBytes === 67108864, `-Xmx64m did not land: ${heap.sizeBytes}`, RAW.A_GCLOG);
PROV.heap = {
  cmd: 'gc.log ← -Xlog:gc+heap+coops=debug:file=gc.log:uptime ；region 数与区间 ← jcmd <pid> GC.heap_info；G1HeapRegionSize ← -XX:+PrintFlagsFinal',
  out: `gc.log:\n${RAW.A_GCLOG}\n\njcmd ${A.PID} GC.heap_info:\n${RAW.A_HEAPINFO}`,
  note: `三个来源互相咬合：gc.log 的 Heap address、GC.heap_info 的 [start,end)、flags.MaxHeapSize 都是 64MB；region size 1MB（heap_info 与 G1HeapRegionSize 已断言相等），区间跨度正好 ${heap.regionCountCheck} 个 region。基址 ${heap.baseHex} 与 Windows 侧完全相同，因为 HeapBaseMinAddress=2GB + 显式 -Xmx64m 把它钉住了。`,
};

/* ---------------- NMT ---------------- */
function parseNmt(text, rawForError) {
  const total = /Total:\s*reserved=(\d+)KB,\s*committed=(\d+)KB/.exec(text);
  assert(total, 'NMT: no "Total:" line', rawForError);
  const cats = new Map();
  let cur = null;
  for (const line of text.split('\n')) {
    const c = /^\s*-\s+(.+?)\s+\(reserved=(\d+)KB,\s*committed=(\d+)KB\)/.exec(line);
    if (c) { cur = { name: c[1].trim(), reservedKb: Number(c[2]), committedKb: Number(c[3]), sub: [] }; cats.set(cur.name, cur); continue; }
    if (cur && /^\s+\(/.test(line)) cur.sub.push(line.replace(/^\s+/, ''));
  }
  assert(cats.size > 8, 'NMT: suspiciously few categories', rawForError);
  return { total: { reservedKb: Number(total[1]), committedKb: Number(total[2]) }, cats };
}
const nmtA = parseNmt(RAW.A_NMT, RAW.A_NMT);
const nmtB = parseNmt(RAW.B_NMT, RAW.B_NMT);
const cat = (src, name) => { const c = src.cats.get(name); assert(c, `NMT category "${name}" missing`, clip([...src.cats.keys()].join(' | '), 600)); return c; };
/** a number from the NMT sub-block that starts on the marker line (fields may sit on the next 3 lines) */
function blockNum(c, marker, field, raw) {
  const i = c.sub.findIndex((l) => new RegExp(marker).test(l));
  assert(i >= 0, `NMT ${c.name}: no "${marker}" block`, raw);
  for (let j = i + 1; j <= i + 3 && j < c.sub.length; j++) {
    const m = new RegExp(`${field}=(\\d+)KB`).exec(c.sub[j]);
    if (m) return Number(m[1]);
    if (new RegExp(marker).test(c.sub[j])) break;   // ran into the next block
  }
  assert(false, `NMT ${c.name}: "${marker}" block has no ${field}`, `${c.sub.join('\n')}\n---\n${raw}`);
}
const mmapOf = (c, raw) => {
  const line = c.sub.find((l) => /mmap:/.test(l));
  assert(line, `NMT ${c.name}: no mmap: line`, raw);
  return { reservedKb: Number(/reserved=(\d+)KB/.exec(line)[1]), committedKb: Number(/committed=(\d+)KB/.exec(line)[1]) };
};
const B_ = (c) => ({ reservedKb: c.reservedKb, committedKb: c.committedKb });
const classCat = cat(nmtA, 'Class');
const classSub = classCat.sub.join('\n');
assert(/\(classes #\d+\)/.test(classSub) && /instance classes #\d+, array classes #\d+/.test(classSub),
  'NMT Class block lacks the classes counters', RAW.A_NMT);
const threadCat = cat(nmtA, 'Thread');
const heapCat = cat(nmtA, 'Java Heap');
const codeCat = cat(nmtA, 'Code');
const metaCat = cat(nmtA, 'Metaspace');
/**
 * The same four counters, read off every quiescent snapshot we took.  NMT's
 * numbers are probe-relative (the Hold wrapper loads classes and the attach
 * API creates a thread), so a single number is not comparable across machines
 * unless the deltas are recorded too.
 */
const nmtD = parseNmt(RAW.D_NMT, RAW.D_NMT);
const nmtE = parseNmt(RAW.E_NMT, RAW.E_NMT);
function nmtDigest(src, raw, pid) {
  const c = cat(src, 'Class');
  const t = cat(src, 'Thread');
  const cm = /\(classes #(\d+)\)/.exec(c.sub.join(' '));
  const tm = /\(thread #(\d+)\)/.exec(t.sub.join(' '));
  assert(cm, 'NMT variant block has no "(classes #N)"', raw);
  assert(tm, 'NMT variant block has no "(thread #N)"', raw);
  return {
    pid: num(String(pid).trim(), 'variant pid', String(pid)),
    totalReservedKb: src.total.reservedKb, totalCommittedKb: src.total.committedKb,
    classReservedKb: c.reservedKb, classCommittedKb: c.committedKb,
    classes: Number(cm[1]), thread: Number(tm[1]), threadReservedKb: t.reservedKb, threadCommittedKb: t.committedKb,
    heapCommittedKb: cat(src, 'Java Heap').committedKb,
    metaspaceCommittedKb: cat(src, 'Metaspace').committedKb,
    codeCommittedKb: cat(src, 'Code').committedKb,
  };
}
const nmt = {
  total: nmtA.total,
  Heap: B_(heapCat),
  Class: {
    ...B_(classCat),
    classes: Number(/\(classes #(\d+)\)/.exec(classSub)[1]),
    instanceClasses: Number(/instance classes #(\d+)/.exec(classSub)[1]),
    arrayClasses: Number(/array classes #(\d+)/.exec(classSub)[1]),
    metadataReservedKb: blockNum(classCat, '\\(\\s+Metadata:', 'reserved', RAW.A_NMT),
    metadataCommittedKb: blockNum(classCat, '\\(\\s+Metadata:', 'committed', RAW.A_NMT),
    metadataUsedKb: blockNum(classCat, '\\(\\s+Metadata:', 'used', RAW.A_NMT),
    classSpaceReservedKb: blockNum(classCat, 'Class space:', 'reserved', RAW.A_NMT),
    classSpaceUsedKb: blockNum(classCat, 'Class space:', 'used', RAW.A_NMT),
    mmapReservedKb: mmapOf(classCat, RAW.A_NMT).reservedKb,
    mmapCommittedKb: mmapOf(classCat, RAW.A_NMT).committedKb,
  },
  Thread: { ...B_(threadCat), count: Number(/\(thread #(\d+)\)/.exec(threadCat.sub.join(' '))[1]) },
  Code: { ...B_(codeCat), mmapReservedKb: mmapOf(codeCat, RAW.A_NMT).reservedKb, mmapCommittedKb: mmapOf(codeCat, RAW.A_NMT).committedKb },
  GC: B_(cat(nmtA, 'GC')),
  Compiler: B_(cat(nmtA, 'Compiler')),
  Symbol: B_(cat(nmtA, 'Symbol')),
  Arena: B_(cat(nmtA, 'Arena Chunk')),
  Internal: B_(cat(nmtA, 'Internal')),
  Other: nmtA.cats.has('Other') ? B_(cat(nmtA, 'Other')) : null,
  Metaspace: { ...B_(metaCat), mmapReservedKb: mmapOf(metaCat, RAW.A_NMT).reservedKb, mmapCommittedKb: mmapOf(metaCat, RAW.A_NMT).committedKb },
  SharedClassSpace: nmtA.cats.has('Shared class space') ? B_(cat(nmtA, 'Shared class space')) : null,
  Module: nmtA.cats.has('Module') ? B_(cat(nmtA, 'Module')) : null,
  Synchronization: nmtA.cats.has('Synchronization') ? B_(cat(nmtA, 'Synchronization')) : null,
  Safepoint: nmtA.cats.has('Safepoint') ? B_(cat(nmtA, 'Safepoint')) : null,
  NMTItself: nmtA.cats.has('Native Memory Tracking') ? B_(cat(nmtA, 'Native Memory Tracking')) : null,
  Serviceability: nmtA.cats.has('Serviceability') ? B_(cat(nmtA, 'Serviceability')) : null,
  StringDeduplication: nmtA.cats.has('String Deduplication') ? B_(cat(nmtA, 'String Deduplication')) : null,
  ObjectMonitors: nmtA.cats.has('Object Monitors') ? B_(cat(nmtA, 'Object Monitors')) : null,
  categoryNames: [...nmtA.cats.keys()],
  jniRun: { pid: num(B.PID.trim(), 'pid B'), total: nmtB.total, Thread: B_(cat(nmtB, 'Thread')), Class: B_(cat(nmtB, 'Class')), Metaspace: B_(cat(nmtB, 'Metaspace')) },
  /** four quiescent snapshots of the *same* command line, to price the probe and CDS */
  variants: {
    holdHello: { ...nmtDigest(nmtA, RAW.A_NMT, A.PID), probe: 'java $U … Hold Hello（反射跑 main + 打印 8 个 MemoryPoolMXBean + sleep）' },
    bareHello: { ...nmtDigest(nmtD, RAW.D_NMT, D.PID), probe: '同上 + -Dhold.pools=false（完全不碰 ManagementFactory）' },
    cdsOffHello: { ...nmtDigest(nmtE, RAW.E_NMT, E.PID), probe: '同 bareHello 再加 -Xshare:off（不映射 classes.jsa）' },
    holdJniDemo: { ...nmtDigest(nmtB, RAW.B_NMT, B.PID), probe: 'Hold JniDemo（proc.maps 取样的那个进程，libjnidemo.so 已 dlopen）' },
  },
};
assert(/\(classes #\d+\)/.test(classCat.sub.join(' ')), 'NMT Class: classes count not found', RAW.A_NMT);
assert(nmt.Class.classSpaceReservedKb * 1024 === Number(flagVal('CompressedClassSpaceSize')),
  `NMT class-space reserved (${nmt.Class.classSpaceReservedKb}KB) != flag CompressedClassSpaceSize (${Number(flagVal('CompressedClassSpaceSize'))}B)`, RAW.A_NMT);
assert(nmt.Class.metadataCommittedKb >= nmt.Class.metadataUsedKb && nmt.Class.classSpaceUsedKb <= nmt.Class.classSpaceReservedKb,
  'NMT Class block is internally inconsistent', RAW.A_NMT);
assert(nmt.Class.instanceClasses + nmt.Class.arrayClasses === nmt.Class.classes,
  `instance #${nmt.Class.instanceClasses} + array #${nmt.Class.arrayClasses} != classes #${nmt.Class.classes}`, RAW.A_NMT);
assert(nmt.Thread.count >= 15, `NMT thread count looks wrong: ${nmt.Thread.count}`, RAW.A_NMT);
const NV = nmt.variants;
for (const [k, v] of Object.entries(NV)) {
  assert(v.classes > 100 && v.thread >= 15 && v.totalCommittedKb > 50000 && v.heapCommittedKb === 65536,
    `NMT variant "${k}" does not look like a quiescent -Xmx64m JVM`, JSON.stringify(v));
}
assert(NV.bareHello.classes < NV.holdHello.classes,
  `the Hold probe's ManagementFactory pass should load extra classes (${NV.bareHello.classes} → ${NV.holdHello.classes}) — if this flips, the two runs are not comparable`,
  JSON.stringify(NV));
PROV.nmt = {
  cmd: `jcmd ${A.PID} VM.native_memory summary   （Hold Hello 挂住时；被测进程带 -XX:NativeMemoryTracking=summary）；另有 ${D.PID}(-Dhold.pools=false) / ${E.PID}(再 -Xshare:off) / ${B.PID}(Hold JniDemo) 三份同格式快照，见 nmt.variants`,
  out: clip(RAW.A_NMT, 3000),
  note: [
    `取值时刻：Hello 的 main 跑完、Hold 进入 sleep 之后（pid ${A.PID}，classes #${nmt.Class.classes}，thread #${nmt.Thread.count}）。`,
    `Other = null：JDK 17 的 NMT summary 根本没有 "Other" 这个桶（实测分类清单：${nmt.categoryNames.join(' / ')}）。不是采集失败。`,
    'Metaspace 的 reserved 比 GC.heap_info 报的 1114112KB 少，因为 heap_info 那个数是 class space + 非 class 的合计；NMT 把 Class 与 Metaspace 分成两个桶，另有一个 Shared class space（CDS）桶。',
    `nmt.jniRun 是另一进程（Hold JniDemo，pid ${B.PID}）的同时刻数字：proc.maps 的 nmt 列要用它来对齐，所以两套数字都留着，别互相冒充。`,
    `nmt.variants 把"这个数是哪个进程哪个时刻的"钉死：classes # 从 bareHello 的 ${NV.bareHello.classes} 涨到 holdHello 的 ${NV.holdHello.classes}，差 ${NV.holdHello.classes - NV.bareHello.classes} 条就是 Hold 探针自己调 ManagementFactory.getMemoryPoolMXBeans() 的代价（pools[] 那一栏要这个代价，所以 NMT 主口径只能用它）；同一条 bare 口径再关 CDS（-Xshare:off）是 ${NV.cdsOffHello.classes}，说明共享类缓存对 NMT 的这个计数器${NV.cdsOffHello.classes === NV.bareHello.classes ? '没有影响（它只数私有元空间里的类，而 CDS 的类另有 Shared class space 桶）' : `值 ${NV.cdsOffHello.classes - NV.bareHello.classes > 0 ? '+' : ''}${Math.abs(NV.cdsOffHello.classes - NV.bareHello.classes)} 条的影响`}。`,
    `线程数在 NMT 这一侧的口径（variants 里的 thread #）：bareHello ${NV.bareHello.thread} / holdHello ${NV.holdHello.thread} / cdsOff ${NV.cdsOffHello.thread} / jniDemo ${NV.holdJniDemo.thread}；和 ps -T / Thread.print 两个口径怎么对上，见 _provenance.threads。`,
  ].join('\n'),
};

/* ---------------- pools ---------------- */
const pools = [];
for (const line of (RAW.A_STDOUT || '').split('\n')) {
  const m = /^POOL\|(.+)\|(.+)\|(\d+)\|(\d+)\|(-?\d+)$/.exec(line);
  if (m) pools.push({ name: m[1], type: m[2], usedB: Number(m[3]), committedB: Number(m[4]), maxB: Number(m[5]) });
}
assert(pools.length === 8, `expected 8 MemoryPoolMXBean pools, got ${pools.length}`, RAW.A_STDOUT);
for (const want of ['G1 Eden Space', 'G1 Survivor Space', 'G1 Old Gen', 'Metaspace', 'Compressed Class Space'])
  assert(pools.some((p) => p.name === want), `pool ${want} missing`, RAW.A_STDOUT);
PROV.pools = {
  cmd: `Hold 探针在 main 之后、sleep 之前打印 ManagementFactory.getMemoryPoolMXBeans()：name|type|used|committed|max（pid ${A.PID}）`,
  out: (RAW.A_STDOUT || '').split('\n').filter((l) => /^(POOL\||HELLO|Hello)/.test(l)).join('\n'),
  note: 'maxB = -1 是 MXBean 的"无界"约定（堆三池的上限由 -Xmx 管，不走 pool max）。池名与 Windows 侧一致。',
};

/* ---------------- flags ---------------- */
const boolOf = (k) => { const v = flagVal(k); return v === 'true' ? true : v === 'false' ? false : v; };
const intOf = (k) => num(flagVal(k), k, FLAGS_TEXT);
const flags = {
  ThreadStackSize: intOf('ThreadStackSize'),
  MaxThreadCount: null,
  StringTableSize: intOf('StringTableSize'),
  ReservedCodeCacheSize: intOf('ReservedCodeCacheSize'),
  NonNMethodCodeHeapSize: intOf('NonNMethodCodeHeapSize'),
  ProfiledCodeHeapSize: intOf('ProfiledCodeHeapSize'),
  NonProfiledCodeHeapSize: intOf('NonProfiledCodeHeapSize'),
  CompressedClassSpaceSize: intOf('CompressedClassSpaceSize'),
  UseCompressedClassPointers: boolOf('UseCompressedClassPointers'),
  UseCompressedOops: boolOf('UseCompressedOops'),
  HeapBaseMinAddress: intOf('HeapBaseMinAddress'),
  UseG1GC: boolOf('UseG1GC'),
  NewRatio: intOf('NewRatio'),
  ConcGCThreads: intOf('ConcGCThreads'),
  ParallelGCThreads: intOf('ParallelGCThreads'),
  ActiveProcessorCount: intOf('ActiveProcessorCount'),
  CodeCacheExpansionSize: intOf('CodeCacheExpansionSize'),
  MaxHeapSize: intOf('MaxHeapSize'),
  InitialHeapSize: intOf('InitialHeapSize'),
  G1HeapRegionSize: intOf('G1HeapRegionSize'),
  ObjectAlignmentInBytes: intOf('ObjectAlignmentInBytes'),
  CICompilerCount: intOf('CICompilerCount'),
  UseSerialGC: boolOf('UseSerialGC'),
  UseAdaptiveSizePolicy: boolOf('UseAdaptiveSizePolicy'),
  NativeMemoryTracking: flagVal('NativeMemoryTracking'),
  MetaspaceSize: intOf('MetaspaceSize'),
  MaxMetaspaceSize: flagVal('MaxMetaspaceSize'),
  SurvivorRatio: intOf('SurvivorRatio'),
  MinHeapFreeRatio: intOf('MinHeapFreeRatio'),
  MaxHeapFreeRatio: intOf('MaxHeapFreeRatio'),
  totalFlagsPrinted: FLAGS.size,
  origin: {
    ThreadStackSize: FLAGS.get('ThreadStackSize').origin,
    UseG1GC: FLAGS.get('UseG1GC').origin,
    MaxHeapSize: FLAGS.get('MaxHeapSize').origin,
    ReservedCodeCacheSize: FLAGS.get('ReservedCodeCacheSize').origin,
    CompressedClassSpaceSize: FLAGS.get('CompressedClassSpaceSize').origin,
    HeapBaseMinAddress: FLAGS.get('HeapBaseMinAddress').origin,
    G1HeapRegionSize: FLAGS.get('G1HeapRegionSize').origin,
    ConcGCThreads: FLAGS.get('ConcGCThreads').origin,
    CICompilerCount: FLAGS.get('CICompilerCount').origin,
  },
};
assert(flags.MaxHeapSize === 67108864 && flags.InitialHeapSize === 67108864, `-Xms64m -Xmx64m did not land`, clip(FLAGS_TEXT, 2000));
assert(/summary/.test(flags.NativeMemoryTracking), 'NMT flag not on', flags.NativeMemoryTracking);
PROV.flags = {
  cmd: cmd.flagsCmd + '（这是唯一一次不带 -Xlog 的统一参数运行）',
  out: FLAGS_TEXT.split('\n').filter((l) => /\s(ThreadStackSize|StringTableSize|ReservedCodeCacheSize|NonNMethodCodeHeapSize|ProfiledCodeHeapSize|NonProfiledCodeHeapSize|CompressedClassSpaceSize|UseCompressedClassPointers|UseCompressedOops|HeapBaseMinAddress|UseG1GC|NewRatio|ConcGCThreads|ParallelGCThreads|ActiveProcessorCount|CodeCacheExpansionSize|MaxHeapSize|InitialHeapSize|G1HeapRegionSize|ObjectAlignmentInBytes|CICompilerCount|MaxThreadCount)\s+=/.test(l)).join('\n'),
  note: [
    'MaxThreadCount = null：这个 flag 在 JDK 17 里不存在（grep -i maxthread flags.txt 零命中；它是 JDK 22 才引入的），不是采集失败。',
    `MaxMetaspaceSize = ${flags.MaxMetaspaceSize} = 无符号 64 位 -1，即"无上限"，所以这里按字符串存。`,
    'maps 打标的三个锚点：ThreadStackSize=1024(k)、CompressedClassSpaceSize=1073741824、ReservedCodeCacheSize=251658240。',
    `origin 记的就是 {ergonomic}/{command line}/{default} 那一列：堆大小是 command line（显式钉住），其余多为 ergonomic/default —— 换一台机器这些会变，动画里必须按 flag 实际值取，不写死。`,
  ].join('\n'),
};

/* ---------------- threads ---------------- */
function parseThreadPrint(text) {
  const lines = text.split('\n');
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^"([^"]+)"(?: #(\d+))?( daemon)?(?: prio=(\d+))?\s+os_prio=(-?\d+)\s+cpu=(\S+)\s+elapsed=(\S+)\s+tid=(0x[0-9a-f]+)\s+nid=(0x[0-9a-f]+)\s+(.*)$/.exec(lines[i]);
    if (!m) continue;
    const sp = /\[(0x[0-9a-f]+)\]/.exec(m[10]);
    let stateName = null;
    for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {
      const sm = /^\s*java\.lang\.Thread\.State:\s+([A-Z_]+)/.exec(lines[j]);
      if (sm) { stateName = sm[1]; break; }
    }
    rows.push({
      name: m[1], threadNo: m[2] ? Number(m[2]) : null, daemon: !!m[3], prio: m[4] ? Number(m[4]) : null,
      osPrio: Number(m[5]), tid: m[8], nid: m[9],
      state: m[10].replace(/\s*\[0x[0-9a-f]+\]\s*$/, '').trim(),
      stackSp: sp ? sp[1] : null, stateName,
      kind: m[2] ? 'java' : 'vm',
    });
  }
  return rows;
}
/** thr.log → { tid → {name, lo, hi, kb} }; name↔tid joined through "pthread id" */
function parseThrLog(text) {
  const byPthread = new Map();
  const stacks = new Map();
  for (const line of text.split('\n')) {
    let m = /Thread "([^"]+)" started \(pthread id: (\d+)/.exec(line);
    if (m) { byPthread.set(m[2], { name: m[1] }); continue; }
    m = /Thread is alive \(tid: (\d+), pthread id: (\d+)\)/.exec(line);
    if (m) { const e = byPthread.get(m[2]) || {}; e.tid = Number(m[1]); byPthread.set(m[2], e); continue; }
    m = /Thread (\d+) stack dimensions: (0x[0-9a-f]+)-(0x[0-9a-f]+) \((\d+)k\)/.exec(line);
    if (m) { stacks.set(Number(m[1]), { tid: Number(m[1]), lo: m[2], hi: m[3], kb: Number(m[4]) }); continue; }
    m = /Thread attached \(tid: (\d+), pthread id: (\d+), stack: (0x[0-9a-f]+) - (0x[0-9a-f]+) \((\d+)K\)/.exec(line);
    if (m) stacks.set(Number(m[1]), { tid: Number(m[1]), hi: m[3], lo: m[4], kb: Number(m[5]), main: true });
  }
  for (const [, e] of byPthread) if (e.tid && stacks.has(e.tid) && e.name) stacks.get(e.tid).name = e.name;
  return stacks;
}
const tpA = parseThreadPrint(RAW.A_TP);
assert(tpA.length >= 15, `Thread.print yielded only ${tpA.length} threads`, clip(RAW.A_TP, 3000));
assert(tpA.some((t) => t.name === 'main'), 'no main thread in the dump', clip(RAW.A_TP, 1500));
/**
 * Multi's w1/w2 cannot be caught by any live snapshot (they live <1 ms) and
 * thr.log still calls them "Unknown thread" (the name is set after the log
 * line).  What IS observable in thr.log, in order, is: which JavaThreads exit
 * before the main thread detaches.  That set is exactly the user threads the
 * program created and joined; their creation order gives w1 then w2.
 * Everything returned here is a measured range; only the *name* is attributed.
 */
function parseUserWorkers(text) {
  const lines = text.split('\n');
  const stacks = parseThrLog(text);
  const names = new Map();          // tid -> name reported at "started"
  {
    const byPthread = new Map();
    for (const line of lines) {
      let m = /Thread "([^"]+)" started \(pthread id: (\d+)/.exec(line);
      if (m) { byPthread.set(m[2], m[1]); continue; }
      m = /Thread is alive \(tid: (\d+), pthread id: (\d+)\)/.exec(line);
      if (m && byPthread.has(m[2])) names.set(Number(m[1]), byPthread.get(m[2]));
    }
  }
  let mainTid = null, mainDetachAt = -1;
  const exits = [];
  lines.forEach((line, i) => {
    if (mainTid === null) { const m = /Thread attached \(tid: (\d+)/.exec(line); if (m) mainTid = Number(m[1]); }
    const e = /JavaThread exiting \(tid: (\d+)\)/.exec(line);
    if (e) exits.push({ tid: Number(e[1]), at: i });
    if (/JavaThread detaching/.test(line) && mainDetachAt < 0 && e === null) {
      const d = /JavaThread detaching \(tid: (\d+)\)/.exec(line);
      if (d && Number(d[1]) === mainTid) mainDetachAt = i;
    }
  });
  assert(mainTid !== null, 'thr.log has no "Thread attached" line for the main thread', clip(text, 800));
  assert(mainDetachAt >= 0, 'thr.log has no "JavaThread detaching" line for the main thread', clip(text, 800));
  return exits
    .filter((x) => x.at < mainDetachAt && x.tid !== mainTid)
    .sort((a, b) => a.tid - b.tid)
    .map((x) => {
      const s = stacks.get(x.tid);
      assert(s, `user worker tid ${x.tid} has no stack range`, clip(text, 1500));
      return { tid: x.tid, logName: names.get(x.tid) ?? null, stackKb: s.kb, stackLo: s.lo, stackHi: s.hi };
    });
}
const stacksA = parseThrLog(RAW.A_THRLOG);
const parseUserWorkersMainTid = (text) => Number(/Thread attached \(tid: (\d+)/.exec(text || '')?.[1] ?? -1);const stacksArr = [...stacksA.values()];
/**
 * Join Thread.print rows to thr.log stack ranges.  Primary key: nid (the OS tid
 * printed as hex) == the decimal tid in thr.log.  Fallback: the current stack
 * pointer HotSpot prints in [0x…] falls strictly inside a reported range.  Both
 * are real measurements; a thread that matches neither gets null.
 */
function joinStacks(rows, stacks) {
  const arr = [...stacks.values()];
  for (const t of rows) {
    const nid = Number(BigInt(t.nid));
    let s = stacks.get(nid) || null;
    let how = s ? 'nid' : null;
    if (!s && t.stackSp) {
      const sp = Number(BigInt(t.stackSp));
      s = arr.find((x) => sp >= Number(BigInt(x.lo)) && sp < Number(BigInt(x.hi))) || null;
      if (s) how = 'sp';
    }
    t.stackKb = s ? s.kb : null;
    t.stackLo = s ? s.lo : null;
    t.stackHi = s ? s.hi : null;
    t.stackFrom = how;
  }
  return rows;
}
joinStacks(tpA, stacksA);
const noStack = tpA.filter((t) => t.stackKb === null).map((t) => `${t.name}(nid=${t.nid})`);
assert(tpA.filter((t) => t.stackKb !== null).length >= 15,
  `only ${tpA.length - noStack.length}/${tpA.length} threads could be joined to a stack range`, `thr.log:\n${clip(RAW.A_THRLOG, 2000)}\n\ndump:\n${clip(RAW.A_TP, 2000)}`);
const psOf = (text) => {
  const rows = text.split('\n').slice(1).map((l) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), spid: Number(m[2]), tty: m[3], time: m[4], cmd: m[5].trim() }));
  assert(rows.length > 5, 'ps -T parse failed', text);
  return rows;
};
const psA = psOf(RAW.A_PS);
const tpNids = tpA.map((t) => Number(BigInt(t.nid)));
const psSpids = psA.map((r) => r.spid);
/**
 * Three honest thread counts, because "how many threads does a quiescent JVM
 * have" has three different answers on Linux and the animation must not blur
 * them (implementation doc §十, row `threads.table[]`):
 *   javaLevelCount — rows of `jcmd <pid> Thread.print`: every thread HotSpot
 *                    knows (JavaThreads incl. main + VM-level ones + the
 *                    lazily created Attach Listener).
 *   nmtCount       — the `thread #N` in NMT's Thread category: same set,
 *                    counted by the VM's own bookkeeping.
 *   osTaskCount    — `ps -T -p <pid>` / /proc/<pid>/status Threads: kernel
 *                    tasks, i.e. one MORE, because on Linux `java` starts the
 *                    VM in a *second* thread (JLI_Launch -> ContinueInNewThread
 *                    moves the JVM onto a pthread with a proper stack) and the
 *                    initial thread (tid == pid) stays alive blocked in
 *                    thread_join.  HotSpot never wraps it, so it appears in no
 *                    Thread.print dump.
 */
const threads = {
  atMain: tpA.map((t) => ({
    name: t.name, tid: t.tid, nid: t.nid, daemon: t.daemon, prio: t.prio,
    state: t.state, javaLevel: t.stateName, stack: t.stackSp, stackKb: t.stackKb,
    threadNo: t.threadNo, kind: t.kind, stackLo: t.stackLo, stackHi: t.stackHi, osPrio: t.osPrio, stackFrom: t.stackFrom,
  })),
  javaLevelCount: tpA.length,
  javaLevelNamedCount: tpA.filter((t) => t.kind === 'java').length,
  vmLevelCount: tpA.filter((t) => t.kind === 'vm').length,
  nmtCount: nmt.Thread.count,
  osTaskCount: psA.length,
  countReconciliation: {
    javaLevel: tpA.length,
    nmt: nmt.Thread.count,
    osTask: psA.length,
    procStatusThreads: kb(RAW.A_STATUS, 'Threads'),
    tasksWithoutHotSpotThread: psSpids.filter((s) => !tpNids.includes(s)),
    hotSpotThreadsWithoutTask: tpNids.filter((n) => !psSpids.includes(n)),
    why: 'Thread.print 与 NMT 数的是同一批"HotSpot 知道的线程"；ps -T 多的那一条是 pid 本身（tid == pid 的初始线程），它在 Linux 上被 JLI_Launch/ContinueInNewThread 留在 pthread_join 里等 JVM 的 main 线程跑完，VM 不知道它，所以任何 Java 侧清单里都没有它。',
  },
  osLevel: {
    taskCount: psA.length,
    children: Number(/children=(\d+)/.exec(RAW.A_TASKS)?.[1] ?? NaN),
    procStatusThreads: kb(RAW.A_STATUS, 'Threads'),
    rssKb: kb(RAW.A_STATUS, 'VmRSS'),
    vmSizeKb: kb(RAW.A_STATUS, 'VmSize'),
    psNames: psA.map((r) => r.cmd),
    psSpids,
  },
  javaLevelNames: tpA.filter((t) => t.kind === 'java').map((t) => t.name),
  vmLevelNames: tpA.filter((t) => t.kind === 'vm').map((t) => t.name),
  /* w1/w2 of Multi: no live snapshot exists — see _provenance.threads.note */
  atMulti: null,
  multiWorkersFromThrLog: (() => {
    const w = parseUserWorkers(RAW.C_THRLOG);
    assert(w.length === 2, `Multi should create exactly 2 user threads that finish before main detaches, found ${w.length}`, clip(RAW.C_THRLOG, 2500));
    assert(w[0].stackLo !== w[1].stackLo, 'the two worker stacks overlap', JSON.stringify(w));
    assert(w.every((x) => x.stackKb === flags.ThreadStackSize), `worker stack size != ThreadStackSize(${flags.ThreadStackSize})`, JSON.stringify(w));
    return w.map((x, i) => ({
      name: `w${i + 1}`, nameEvidence: 'inferred', osTid: x.tid, tid: null, nid: `0x${x.tid.toString(16)}`,
      prio: null, daemon: null, state: null, javaLevel: null, stack: null, threadNo: null,
      stackKb: x.stackKb, stackLo: x.stackLo, stackHi: x.stackHi, stackFrom: 'thr.log',
      thrLogName: x.logName,
    }));
  })(),
  stacksMissingInThrLog: noStack,
};
assert(Number.isFinite(threads.osTaskCount) && threads.osTaskCount >= threads.javaLevelCount,
  `ps -T taskCount (${threads.osTaskCount}) is below the Thread.print row count (${threads.javaLevelCount})`, `${RAW.A_PS}\n${clip(RAW.A_TP, 2500)}`);
assert(threads.osTaskCount === threads.javaLevelCount + threads.countReconciliation.tasksWithoutHotSpotThread.length,
  `the three thread counts do not reconcile: os=${threads.osTaskCount} javaLevel=${threads.javaLevelCount} extra=${JSON.stringify(threads.countReconciliation.tasksWithoutHotSpotThread)}`,
  `${RAW.A_PS}\n${clip(RAW.A_TP, 2500)}`);
assert(threads.nmtCount === threads.javaLevelCount,
  `NMT's thread #${threads.nmtCount} != Thread.print's ${threads.javaLevelCount} rows — the two views disagree, find out which one grew`,
  `${RAW.A_NMT}\n${clip(RAW.A_TP, 2500)}`);
assert(threads.countReconciliation.tasksWithoutHotSpotThread.includes(num(A.PID.trim(), 'pid A', A.PID)),
  'the extra OS task is not the initial (tid == pid) launcher thread — the "java starts the VM in a second thread" story needs re-checking',
  `${RAW.A_PS}\npid=${A.PID}`);
assert(threads.osLevel.procStatusThreads === threads.osTaskCount,
  `/proc/pid/status Threads (${threads.osLevel.procStatusThreads}) != ps -T rows (${threads.osTaskCount})`, RAW.A_STATUS);
assert(threads.osLevel.children === 0, `unexpected child processes: ${threads.osLevel.children}`, RAW.A_TASKS);
PROV.threads = {
  cmd: `jcmd ${A.PID} Thread.print（先做一次预热 attach 再取正式快照）+ 同进程 thr.log（-Xlog:os+thread=debug）+ ps -T -p ${A.PID} + /proc/${A.PID}/status + jcmd ${A.PID} VM.native_memory summary`,
  out: clip(RAW.A_TP.split('\n').slice(0, 24).join('\n'), 2200) + '\n\nps -T:\n' + RAW.A_PS,
  note: [
    `三个口径分开存，不再只有一个含糊的 count：javaLevelCount=${threads.javaLevelCount}（jcmd Thread.print 的行数：JavaThread + VM 级线程 + Attach Listener，其中带 #N 的 JavaThread ${threads.javaLevelNamedCount} 条、VM 级 ${threads.vmLevelCount} 条）、nmtCount=${threads.nmtCount}（NMT "Thread (reserved=…, committed=…) (thread #N)"）、osTaskCount=${threads.osTaskCount}（ps -T 的内核任务数，/proc/pid/status 的 Threads 也是 ${threads.osLevel.procStatusThreads}）。`,
    `20 vs 21 的差就在这儿：ps -T 里比 Thread.print 多出来的那个 SPID 是 ${JSON.stringify(threads.countReconciliation.tasksWithoutHotSpotThread)}，正好等于 pid ${A.PID} —— Linux 的 java 启动器在 JLI_Launch→ContinueInNewThread 里把真正的 JVM 搬到一个新 pthread 上跑（初始线程栈太小），自己留在 pthread_join 上睡着。HotSpot 不知道它的存在，所以它既不进 Thread.print、也不进 NMT 的 thread #N，但内核数得出它。已断言：osTaskCount = javaLevelCount + 差集大小，且 nmtCount == javaLevelCount。`,
    'Attach Listener 在 Linux 上是懒建的，由本脚本的第一次 jcmd attach 唤起；Windows 那份 19 线程清单同样含它，两边口径一致（差异见 notes 的跨机对账：本机 C1 编译器线程有 2 条、Windows 那份只有 1 条，这就是 20 vs 19 的来源）。',
    '字段口径：state = HotSpot 的 os 级描述（runnable / waiting on condition / in Object.wait()）；javaLevel = 下一行的 java.lang.Thread.State（RUNNABLE/WAITING/TIMED_WAITING），VM 级线程没有这一行所以是 null；threadNo = 线程名后面的 #N；stack = Thread.print 方括号里的当前 SP；stackLo/stackHi/stackKb 来自 thr.log 的 "Thread <tid> stack dimensions: lo-hi (1024k)"，与 flags.ThreadStackSize=1024 交叉验证。',
    `thr.log 里找不到栈区间的线程：${noStack.length ? noStack.join(', ') : '无'}（找不到就写 null，不猜）。`,
    'atMulti = null：Multi 的 w1/w2 只活不到 1ms（thr.log 里 0.029s 同一拍内创建并退出），任何外部快照（jcmd Thread.print）都追不上，而 thr.log 那一刻的名字还印成 "Unknown thread"（HotSpot 在打完 started 行之后才设名字）。',
    '所以真实栈区间改放在 threads.multiWorkersFromThrLog：规则是"在 main 的 JavaThread detaching 之前就先 JavaThread exiting 的那批 tid"，实测正好 2 条、栈大小都等于 ThreadStackSize=1024k、两个 stackLo 互不相同（三条断言把住）。名字 w1/w2 是按创建顺序（tid 升序）归属的，所以每条都带 nameEvidence:"inferred"；prio/daemon/state 一律 null，因为没有任何实测来源（虽然读 Multi.java 能推出来，但那不是实测）。',
    'atMain[].stackFrom 记录该线程的栈区间是按 nid 还是按 SP 落点匹配到的：nid 主键在 Linux 上对得上（Thread.print 的 nid == thr.log 的 tid），SP 落点是兜底。',
  ].join('\n'),
};

/* ---------------- proc ---------------- */
const mapsRows = parseMaps(RAW.B_MAPS);
assert(mapsRows.length > 100, `only ${mapsRows.length} maps rows`, clip(RAW.B_MAPS, 1500));
/*
 * The address space we label is JniDemo's, so every constraint has to come from
 * *that* process: NMT/heap_info/metaspace numbers from run B, not run A.
 */
const classCatB = cat(nmtB, 'Class');
const metaCatB = cat(nmtB, 'Metaspace');
const classMmapB = mmapOf(classCatB, RAW.B_NMT);
const metaMmapB = mmapOf(metaCatB, RAW.B_NMT);
const heapRangeB = /\[(0x[0-9a-f]+),\s*(0x[0-9a-f]+)\)/.exec(RAW.B_HEAPINFO);
assert(heapRangeB, 'run B GC.heap_info has no heap range', RAW.B_HEAPINFO);
const smaps = parseSmaps(RAW.B_SMAPS);
const roll = parseKbList(RAW.B_ROLLUP);
const statusB = parseKbList(RAW.B_STATUS);
assert(roll.Rss && roll.Pss, 'smaps_rollup parse failed', RAW.B_ROLLUP);
// kernel 6.18's smaps_rollup has no Vsz/VmSize line — total virtual size comes
// from /proc/<pid>/status instead (VmSize / VmPeak).
assert(statusB.VmSize && statusB.VmPeak, '/proc/pid/status lacks VmSize/VmPeak', RAW.B_STATUS);
const HEAP_LO = Number(BigInt(heapRange[1]));
const HEAP_HI = Number(BigInt(heapRange[2]));
assert(heapRangeB[1] === heapRange[1] && heapRangeB[2] === heapRange[2],
  `heap range differs between the Hello run (${heapRange[1]}) and the JniDemo run (${heapRangeB[1]})`, `${RAW.A_HEAPINFO}\n${RAW.B_HEAPINFO}`);
/**
 * contiguous run of anonymous mappings totalling exactly `target` bytes.
 * `committedKb` / `needExec` are extra constraints so the hit is unique.
 */
function anonWindow(target, { committedKb = null, needExec = false } = {}) {
  const hits = [];
  for (let i = 0; i < mapsRows.length; i++) {
    if (mapsRows[i].path !== '') continue;
    let j = i, end = mapsRows[i].end, sum = mapsRows[i].end - mapsRows[i].start;
    let com = mapsRows[i].perm[1] === 'w' ? sum : 0, exec = /x/.test(mapsRows[i].perm);
    while (sum < target && j + 1 < mapsRows.length) {
      const n = mapsRows[j + 1];
      if (n.path !== '' || n.start !== end) break;
      j++; end = n.end; sum += n.end - n.start;
      if (n.perm[1] === 'w') com += n.end - n.start;
      if (/x/.test(n.perm)) exec = true;
    }
    if (sum !== target) continue;
    if (needExec && !exec) continue;
    if (committedKb !== null && Math.round(com / 1024) !== committedKb) continue;
    hits.push({ start: mapsRows[i].start, end, committedKb: Math.round(com / 1024), exec });
  }
  return hits;
}
const wClass = anonWindow(flags.CompressedClassSpaceSize, { committedKb: classMmapB.committedKb });
const wCode = anonWindow(flags.ReservedCodeCacheSize, { needExec: true });
const wMeta = anonWindow(metaMmapB.reservedKb * 1024, { committedKb: metaMmapB.committedKb });
const stacksB = [...parseThrLog(RAW.B_THRLOG).values()];
const pick = (hits, what) => {
  if (hits.length === 1) return hits[0];
  return null;   // ambiguous → leave the rows unlabelled rather than guess
};
const winClass = pick(wClass, 'class space');
const winCode = pick(wCode, 'code cache');
const winMeta = pick(wMeta, 'metaspace');
function nmtLabel(r) {
  if (r.path !== '') return null;
  if (r.start >= HEAP_LO && r.end <= HEAP_HI) return 'Heap';
  const inWin = (w) => w && r.start >= w.start && r.end <= w.end;
  if (inWin(winClass)) return 'Class';
  if (inWin(winCode)) return 'Code';
  if (inWin(winMeta)) return 'Metaspace';
  const s = stacksB.find((x) => Number(BigInt(x.lo)) < r.end && Number(BigInt(x.hi)) > r.start);
  if (s) return 'Thread';
  return null;
}
const exePath = (B.EXE || '').trim();
const javaExeRow = mapsRows.find((r) => r.path === exePath || /\/bin\/java$/.test(r.path));
assert(javaExeRow, 'no mapping of the java executable in /proc/maps', clip(RAW.B_MAPS.split('\n').slice(0, 20).join('\n'), 1500));
/*
 * spec:impl §5.2 — the panel shows *relative* offsets, so the base has to be
 * the lowest address in the snapshot.  Anchoring on the launcher's first
 * mapping (as an earlier revision did) is useless here: HotSpot pushes the
 * heap down below 4GB (HeapBaseMinAddress=2GB), i.e. ~106 TB *below* the PIE
 * load base, so every heap row got a huge negative `off` and the equal-scale
 * bar in ui-maps.js collapsed.  min(start) makes every off >= 0, and the row
 * that sits at the base is the heap itself — which is exactly the entity the
 * animation grows first.  Absolute start/end are still stored for the drawer.
 */
const mapsBase = Math.min(...mapsRows.map((r) => r.start));
const mapsTop = Math.max(...mapsRows.map((r) => r.end));
const baseRow = mapsRows.find((r) => r.start === mapsBase);
assert(baseRow, 'no maps row at the computed base', clip(RAW.B_MAPS, 800));
assert(mapsRows.every((r) => r.start >= mapsBase && r.end <= mapsTop), 'maps base/top does not bound every row', clip(RAW.B_MAPS, 800));
const mapsOut = mapsRows.map((r) => {
  const sm = smaps.get(r.start) || {};
  const n = nmtLabel(r);
  const path = r.path || null;
  return {
    name: path ? (path.startsWith('[') ? path : path.split('/').pop()) : (n ? `${n.toLowerCase()} (anon)` : 'anon'),
    perm: r.perm, fileOff: r.off, sizeKb: Math.round((r.end - r.start) / 1024),
    start: r.start, end: r.end, off: r.start - mapsBase, endOff: r.end - mapsBase, path,
    nmt: n, rssKb: sm.Rss ?? 0, pssKb: sm.Pss ?? 0, dev: r.dev, inode: r.inode,
  };
});
assert(mapsOut.every((r) => r.off >= 0 && r.endOff > r.off), 'a maps row got a negative offset — the base is wrong', JSON.stringify(mapsOut.slice(0, 5)));
assert(mapsOut.filter((r) => r.off === 0).length === 1, 'exactly one row must sit at offset 0', JSON.stringify(mapsOut.filter((r) => r.off < 0x1000)));
const countLabelled = (n) => mapsOut.filter((r) => r.nmt === n).length;
const proc = {
  pid: num((B.PID || '').trim(), 'pid B', B.PID),
  main: 'JniDemo（Hold 包裹，libjnidemo.so 已 dlopen）',
  mapsBase,
  mapsBaseHex: `0x${BigInt(mapsBase).toString(16)}`,
  mapsTop,
  mapsTopHex: `0x${BigInt(mapsTop).toString(16)}`,
  baseChosen: 'min(maps[].start)',
  baseRow: `${baseRow.perm} ${baseRow.path || '(anon)'} @ ${baseRow.start.toString(16)}`,
  mapsSpanBytes: mapsTop - mapsBase,
  mapsSpanTb: +((mapsTop - mapsBase) / 1099511627776).toFixed(2),
  mapsBaseWhy: 'base = 本次快照里最小的 start（实测就是 G1 堆的最低段 0xfc000000）：这样每条 off = start - base 必然 >= 0，面板按比例画偏移条才有意义；换机器时唯一稳定的是堆基址（HeapBaseMinAddress=2GB + 显式 -Xmx64m 把它钉在 0xfc000000），所以以它为原点最可预测。锚在 launcher 首段（PIE 基址，随 ASLR 每次变）会让堆的 off 变成 -106918535745536 这种负数，等于没有归一化。',
  maps: mapsOut,
  rollup: { rssKb: roll.Rss, vszKb: statusB.VmSize, pssKb: roll.Pss, vmPeakKb: statusB.VmPeak ?? null, rssAnonKb: statusB.RssAnon ?? null, rssFileKb: statusB.RssFile ?? null, anonymousKb: roll.Anonymous ?? null, privateDirtyKb: roll['Private_Dirty'] ?? null, sharedCleanKb: roll['Shared_Clean'] ?? null, swapKb: roll.Swap ?? 0 },
  regionCount: mapsRows.length,
  rssSumOfRowsKb: mapsOut.reduce((s, r) => s + r.rssKb, 0),
  labelled: {
    Heap: countLabelled('Heap'), Class: countLabelled('Class'), Code: countLabelled('Code'),
    Metaspace: countLabelled('Metaspace'), Thread: countLabelled('Thread'),
  },
  windows: {
    Class: winClass ? { start: `0x${winClass.start.toString(16)}`, end: `0x${winClass.end.toString(16)}`, hits: wClass.length } : { hits: wClass.length },
    Code: winCode ? { start: `0x${winCode.start.toString(16)}`, end: `0x${winCode.end.toString(16)}`, hits: wCode.length } : { hits: wCode.length },
    Metaspace: winMeta ? { start: `0x${winMeta.start.toString(16)}`, end: `0x${winMeta.end.toString(16)}`, hits: wMeta.length } : { hits: wMeta.length },
  },
  heapRows: mapsRows.filter((r) => r.start >= HEAP_LO && r.end <= HEAP_HI)
    .map((r) => `${r.start.toString(16)}-${r.end.toString(16)} ${r.perm} ${(Math.round((r.end - r.start) / 1024))}KB ${r.path || '(anon)'}`),
};
assert(proc.windows.Class.hits >= 1 && winClass, `class-space window (${flags.CompressedClassSpaceSize}B, committed ${nmt.Class.mmapCommittedKb}KB) not found or ambiguous (${wClass.length} hits)`, clip(RAW.B_MAPS, 3000));
assert(winCode, `code-cache window (${flags.ReservedCodeCacheSize}B incl. an r-x row) not found (${wCode.length} hits)`, clip(RAW.B_MAPS, 3000));
assert(winMeta, `metaspace window (${nmt.Metaspace.mmapReservedKb}KB, committed ${nmt.Metaspace.mmapCommittedKb}KB) not found (${wMeta.length} hits)`, clip(RAW.B_MAPS, 3000));
assert(proc.labelled.Thread >= 15, `only ${proc.labelled.Thread} thread-stack rows labelled from thr.log`, clip(RAW.B_THRLOG, 2000));
const soRows = proc.maps.filter((r) => /libjnidemo\.so/.test(r.path || ''));
assert(soRows.length >= 3, 'libjnidemo.so is not mapped into the process', JSON.stringify(proc.maps.filter((r) => /\.so/.test(r.path || '')).map((r) => r.name).slice(0, 20)));
PROV.proc = {
  cmd: `cat /proc/${proc.pid}/maps ; cat /proc/${proc.pid}/smaps ; cat /proc/${proc.pid}/smaps_rollup   —— 被测进程 = Hold JniDemo（地址空间最全，含 libjnidemo.so）`,
  out: `smaps_rollup:\n${RAW.B_ROLLUP}\n\nmaps 前 8 行:\n${RAW.B_MAPS.split('\n').slice(0, 8).join('\n')}\n\nlibjnidemo.so 的 ${soRows.length} 条映射:\n${soRows.map((r) => `${r.start.toString(16)}-${r.end.toString(16)} ${r.perm} ${r.fileOff.toString(16)} ${r.path}`).join('\n')}`,
  note: [
    'nmt 列的打标规则（每条都是可复算的算术，宁可留 null 也不猜）：',
    `· Heap = 落在 GC.heap_info 报出的 [${heapRange[1]}, ${heapRange[2]}) 内的匿名段（注意 4GB 之下那段还被 CDS 的 classes.jsa 打了三个补丁，所以堆的 rw-p 连续体不是整块 64MB，见 proc.heapRows）。`,
    `· Class = 连续匿名段拼起来正好 = CompressedClassSpaceSize(${flags.CompressedClassSpaceSize}B) 且 rw 之和 = 同进程 NMT Class 的 mmap committed(${classMmapB.committedKb}KB) 的窗口，实测命中 ${wClass.length} 处 → ${winClass ? `0x${winClass.start.toString(16)}–0x${winClass.end.toString(16)}` : '多重命中，放弃打标'}。`,
    `· Code = 拼起来正好 = ReservedCodeCacheSize(${flags.ReservedCodeCacheSize}B) 且含 r-x 段的窗口，命中 ${wCode.length} 处 → ${winCode ? `0x${winCode.start.toString(16)}–0x${winCode.end.toString(16)}` : '—'}；这就是为什么 proc 用的是 JniDemo 进程：同一次运行内的 NMT/heap_info 才能和 maps 对齐。`,
    `· Metaspace = ${metaMmapB.reservedKb}KB 窗口且 rw 之和 = 同进程 NMT Metaspace mmap committed(${metaMmapB.committedKb}KB)，命中 ${wMeta.length} 处 —— 两个数字同时相等才敢打这个标。（必须用 JniDemo 自己那份 NMT 数字：拿 Hello 那份来对齐会差几十 KB 而找不到窗口。）`,
    `· Thread = 与 thr.log 报出的某条 "stack dimensions: lo-hi (1024k)" 相交的匿名段（${proc.labelled.Thread} 行）。`,
    `· 其余匿名段留 null：那些 64MB 对齐、开头一小段 rw-p 后面全 ---p 的块是 glibc 的 malloc arena，不是 JVM 的 NMT 桶 —— MALLOC_ARENA_MAX=2 时这类块从 22 掉到 3（实测差分），所以宁可不打标。`,
    `sizeKb=(end-start)/1024；off = start - mapsBase、endOff = end - mapsBase（字节，一律 >= 0，因为 base = min(maps[].start)，见 proc.baseChosen）；start/end 仍存真实绝对值，只给取证抽屉显示；fileOff 才是 maps 第三列的文件偏移，别和 off 混；rssKb/pssKb 来自 /proc/pid/smaps 的每段 Rss/Pss。`,
    `base 选 min(start) 而不是 launcher 首段（旧版做法）的原因：堆在 0x${HEAP_LO.toString(16)}，比 PIE 加载基址低约 ${((javaExeRow.start - mapsBase) / 1099511627776).toFixed(1)}TB，锚在 launcher 上会让每条堆段的 off 变成一个大负数（上一版实测 -106918535745536），§5.2 的"面板只显示相对偏移 + 等比条"当场失效。现在第 0 条就是堆本身（${baseRow.perm} ${baseRow.path || '(anon)'}），顶栏 chip 显示 base=${proc.mapsBaseHex}。`,
    `rollup 是 smaps_rollup 的整进程账：Rss ${proc.rollup.rssKb}KB / Vsz ${proc.rollup.vszKb}KB / Pss ${proc.rollup.pssKb}KB；逐段 Rss 之和 ${proc.rssSumOfRowsKb}KB（应与 Rss 相当，差值是 smaps 与 smaps_rollup 采样间隔）。`,
  ].join('\n'),
};

/* ---------------- modules / launcher ---------------- */
function parseLs(line) {
  const m = /^\S+\s+\d+\s+(\S+)\s+(\S+)\s+(\d+)\s+(\w{3}\s+[\d\s:]+)\s+(.*)$/.exec((line || '').trim());
  assert(m, `cannot parse ls -la line: ${line}`, line || '');
  return { owner: m[1], group: m[2], size: Number(m[3]), mtime: m[4].trim(), path: m[5] };
}
const mods = parseLs((S.get('MODLS') || '').split('\n').filter((l) => /lib\/modules/.test(l))[0]);
const xxdBytes = [];
for (const line of (S.get('XXD') || '').split('\n')) {
  // xxd's default grouping puts two bytes per token: "dada feca 0000 0100"
  const m = /^[0-9a-f]{8}:\s*((?:[0-9a-f]{2,4}[ ]?)+)[ ]{2}\S/.exec(line);
  if (!m) continue;
  for (const tok of m[1].trim().split(/\s+/)) {
    if (tok.length === 4) xxdBytes.push(tok.slice(0, 2), tok.slice(2, 4));
    else xxdBytes.push(tok);
  }
}
assert(xxdBytes.length >= 32 && xxdBytes.every((b) => /^[0-9a-f]{2}$/.test(b)), 'xxd parse failed', S.get('XXD'));
const ji = {};
for (const line of (S.get('JIMAGEINFO') || '').split('\n')) {
  const m = /^\s*(.+?):\s+(.+?)\s*$/.exec(line);
  if (m) ji[m[1]] = m[2];
}
assert(ji['Resource Count'], 'jimage info gave nothing usable', S.get('JIMAGEINFO'));
const le32 = (i) => Number(BigInt('0x' + [...xxdBytes.slice(i, i + 4)].reverse().join('')));
const modules = {
  path: `${java.home}/lib/modules`,
  sizeBytes: mods.size,
  version: ji['Major Version'] && ji['Minor Version'] ? `${ji['Major Version']}.${ji['Minor Version']}` : null,
  entryCount: Number(ji['Resource Count']),
  headerHex: xxdBytes.slice(0, 32).join(' '),
  headerMagic: xxdBytes.slice(0, 4).join(''),
  headerU32: { magicLE: `0x${[...xxdBytes.slice(0, 4)].reverse().join('')}`, major: le32(4) & 0xffff, minor: le32(4) >> 16, flags: le32(8), resourceCount: le32(12) },
  jimageInfo: ji,
  jimageListLines: Number(S.get('JIMAGELIST')),
  moduleCount: Number((S.get('MODULES') || '').split('\n')[0]),
};
assert(modules.headerMagic === 'dada feca'.replace(/ /g, ''), `unexpected jimage magic ${modules.headerMagic}`, S.get('XXD'));
assert(le32(12) === modules.entryCount, `jimage info's Resource Count (${modules.entryCount}) != u32 at file offset 0x0c (${le32(12)})`, S.get('XXD'));
const exeLs = parseLs((S.get('JAVAFILE') || '').split('\n').find((l) => /bin\/java/.test(l)));
const jliLs = parseLs((S.get('JLI') || '').split('\n').find((l) => /libjli\.so/.test(l)));
const jvmLs = parseLs((S.get('JVM') || '').split('\n').find((l) => /libjvm\.so/.test(l)));
const neededOf = (t) => [...(t || '').matchAll(/Shared library: \[([^\]]+)\]/g)].map((m) => m[1]);
const launcher = {
  javaPath: `${java.home}/bin/java`,
  javaBytes: exeLs.size,
  javaFileDesc: (S.get('JAVAFILE') || '').split('\n')[1] || null,
  libjliPath: `${java.home}/lib/libjli.so`,
  libjliBytes: jliLs.size,
  needed: neededOf(S.get('JAVAELF')),
  libjliNeeded: neededOf(S.get('JLI')),
  jvmDllOrSoPath: `${java.home}/lib/server/libjvm.so`,
  jvmBytes: jvmLs.size,
  rpath: (/Library rpath: \[([^\]]+)\]/.exec(S.get('JAVAELF') || '') || [])[1] || null,
  elfType: (/^\s*Type:\s+(.*)$/m.exec(S.get('JAVAELFH') || '') || [])[1]?.trim() || null,
  entryPoint: (/Entry point address:\s+(\S+)/.exec(S.get('JAVAELFH') || '') || [])[1] || null,
  mappedInTestRun: proc.maps.filter((r) => /\/(bin\/java|lib\/libjli\.so|lib\/server\/libjvm\.so)$/.test(r.path || ''))
    .map((r) => ({ path: r.path, perm: r.perm, sizeKb: r.sizeKb, off: r.off })),
};
assert(launcher.needed.includes('libjli.so'), 'bin/java does not NEED libjli.so', S.get('JAVAELF'));
assert(launcher.javaBytes > 0 && launcher.libjliBytes > 0 && launcher.jvmBytes > 0, 'launcher sizes missing', `${S.get('JAVAFILE')}\n${S.get('JLI')}\n${S.get('JVM')}`);
PROV.modules = {
  cmd: 'ls -la $JAVA_HOME/lib/modules ; xxd -l 64 $JAVA_HOME/lib/modules ; jimage info ; jimage list | wc -l ; java --list-modules | wc -l',
  out: `${S.get('MODLS')}\n${S.get('XXD')}\n${S.get('JIMAGEINFO')}`,
  note: `只读头，不实现 jimage 解析器：magic 实测是 ${modules.headerMagic}（小端 u32 = ${modules.headerU32.magicLE}），设计文档里猜的 0x0b1f… 不对，以这个为准。modules.version=${modules.version} 来自 jimage info 的 Major/Minor，与偏移 0x04 的 u32（minor=${modules.headerU32.minor === 0 ? 0 : modules.headerU32.major}）自洽。entryCount=${modules.entryCount} 是 jimage info 的 "Resource Count"，与偏移 0x0c 处的小端 u32 ${modules.headerU32.resourceCount} 相等（已断言）。jimage list 的行数是 ${modules.jimageListLines}（含目录项），--list-modules 的模块数是 ${modules.moduleCount}：三个数是不同的口径，别混用。`,
};
PROV.launcher = {
  cmd: 'ls -la bin/java lib/libjli.so lib/server/libjvm.so ; file bin/java ; readelf -h bin/java ; readelf -d bin/java | grep -E "NEEDED|RPATH" ; readelf -d libjli.so',
  out: `${S.get('JAVAFILE')}\n${S.get('JAVAELFH')}\n${S.get('JAVAELF')}\n${S.get('JLI')}\n${S.get('JVM')}`,
  note: `bin/java 只有 ${(launcher.javaBytes / 1024).toFixed(1)}KB，NEEDED 只有 ${launcher.needed.join(' / ')}；真正的虚拟机 libjvm.so（${(launcher.jvmBytes / 1048576).toFixed(1)}MB）是 libjli 在运行时 dlopen 进来的，这一步在 syscallSeq.startup 的 openat 里看得见。mappedInTestRun 是这三者在 Hold JniDemo 进程里的实际映射。`,
};

/* ---------------- syscallSeq ---------------- */
function parseStrace(text) {
  const lines = text.split('\n').filter((l) => l.trim());
  assert(lines.length > 20, 'strace output too short', clip(text, 800));
  const rows = [];
  for (const line of lines) {
    const m = /^(\d+) ([a-z0-9_]+)\((.*)\) = (.*)$/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), call: m[2], args: m[3], ret: m[4] });
  }
  assert(rows.length > 20, 'no parsable strace rows', clip(lines.slice(0, 6).join('\n'), 800));
  /*
   * Two OS threads make up "the main line of execution" on Linux:
   *   initialPid    — the process's first thread (tid == pid).  It runs the
   *                   dynamic linker, so it owns the openat/mmap of
   *                   libjvm.so / libjli.so / libz.so.
   *   javaMainPid   — the thread HotSpot calls the main JavaThread (created by
   *                   the JVM, so a *different* tid, always a few above the
   *                   pid).  It runs main(), so it owns the JNI dlopen, the
   *                   clone3 of the user threads and the write(1, …) of the
   *                   program output.
   * Everything else (GC / compiler / worker threads) is filtered out.
   */
  const allPidCounts = {};
  for (const r of rows) allPidCounts[r.pid] = (allPidCounts[r.pid] || 0) + 1;
  const initialPid = rows[0].pid;
  const writer = rows.find((r) => r.call === 'write' && /^\(1,|^\(2,/.test(`(${r.args}`));
  const javaMainPid = writer ? writer.pid
    : Number(Object.entries(allPidCounts).sort((a, b) => b[1] - a[1])[0][0]);
  const keep = new Set([initialPid, javaMainPid]);
  const counts = {};
  const seq = [];
  const dropped = { otherThreads: 0, enoent: 0, reads: 0, otherFdWrites: 0, unparsed: lines.length - rows.length };
  for (const r of rows) {
    if (!keep.has(r.pid)) { dropped.otherThreads++; continue; }
    counts[r.call] = (counts[r.call] || 0) + 1;
    if (r.call === 'openat' && /ENOENT|ENOTDIR|EACCES/.test(r.ret)) { dropped.enoent++; continue; }
    if (r.call === 'read') { dropped.reads++; continue; }
    if (r.call === 'write' && !/^\(1,|^\(2,/.test(`(${r.args}`)) { dropped.otherFdWrites++; continue; }
    if (r.call === 'writev' && !/^fd 1|^fd 2/.test(r.args)) { dropped.otherFdWrites++; continue; }
    seq.push({ seq: seq.length + 1, tid: r.pid, call: r.call, args: r.args, ret: r.ret });
  }
  assert(seq.length > 5, 'nothing survived the strace filter', JSON.stringify(counts));
  return { initialPid, javaMainPid, twoThreads: initialPid !== javaMainPid, counts, allPidCounts, seq, dropped, rawLines: lines.length };
}
const SYS = { startup: parseStrace(ST.startup), threads: parseStrace(ST.threads), jni: parseStrace(ST.jni) };
for (const k of Object.keys(SYS)) assert(SYS[k].seq.length > 5, `syscallSeq.${k} is empty`, JSON.stringify(SYS[k].counts));
assert((SYS.startup.counts.clone3 || 0) > 0, 'no clone3 in the startup trace — thread creation is invisible', JSON.stringify(SYS.startup.counts));
assert(SYS.jni.seq.some((e) => e.call === 'openat' && /libjnidemo\.so/.test(e.args)), 'libjnidemo.so is never opened in the JNI trace', clip(ST.jni, 2000));
assert(SYS.startup.seq.some((e) => e.call === 'openat' && /libjvm\.so/.test(e.args)), 'libjvm.so is never opened in the startup trace', clip(ST.startup, 2000));
assert(SYS.threads.seq.some((e) => e.call === 'clone3' && /CLONE_THREAD/.test(e.args)), 'no CLONE_THREAD clone3 in the Multi trace', clip(ST.threads, 2000));
const syscallSeq = {
  startup: SYS.startup.seq,
  threads: SYS.threads.seq,
  jni: SYS.jni.seq,
  stats: Object.fromEntries(Object.entries(SYS).map(([k, v]) => [k, {
    rawLines: v.rawLines, initialPid: v.initialPid, javaMainPid: v.javaMainPid, twoThreadModelHeld: v.twoThreads,
    kept: v.seq.length, counts: v.counts, dropped: v.dropped,
  }])),
};
PROV.syscallSeq = {
  cmd: cmd.straceCmd,
  out: `startup 前 12 条:\n${SYS.startup.seq.slice(0, 12).map((e) => `${e.seq} ${e.call}(${clip(e.args, 100)}) = ${e.ret}`).join('\n')}\n\njni 阶段 libjnidemo.so 的 dlopen 序列:\n${SYS.jni.seq.filter((e) => /libjnidemo|MAP_FIXED.*4,/.test(e.args)).slice(0, 8).map((e) => `${e.seq} ${e.call}(${clip(e.args, 110)}) = ${e.ret}`).join('\n')}\n\nthreads 阶段的 w1/w2 clone3:\n${SYS.threads.seq.filter((e) => e.call === 'clone3').slice(-2).map((e) => `${e.seq} ${e.call}(${clip(e.args, 150)}) = ${e.ret}`).join('\n')}`,
  note: [
    `三条序列同一套过滤：只留"主线"两个线程 —— 初始线程（tid == pid，动态链接器在它身上 openat/mmap 了 libjvm.so）与 HotSpot 眼里的 main JavaThread（startup ${SYS.startup.javaMainPid} / threads ${SYS.threads.javaMainPid} / jni ${SYS.jni.javaMainPid}，它才跑 main()，所以 dlopen、clone3、write(1,…) 都在它身上）；其它线程全丢（startup 丢 ${SYS.startup.dropped.otherThreads} 条）。丢 = openat 的 ENOENT/ENOTDIR/EACCES 探路（startup 丢 ${SYS.startup.dropped.enoent} 条）、read（丢 ${SYS.startup.dropped.reads} 条）、非 fd1/fd2 的 write；mmap/munmap/mprotect/brk/clone/clone3 与 fd1|2 的 write 全留，未做长度截断。` +
      `保留条数：startup ${syscallSeq.startup.length}（原始 ${SYS.startup.rawLines} 行）/ threads ${syscallSeq.threads.length}（${SYS.threads.rawLines}）/ jni ${syscallSeq.jni.length}（${SYS.jni.rawLines}）。`,
    'seq 是过滤后的序号，不是 strace 文件的行号；每条带 tid 说明出自上面两个线程的哪一个；args/ret 是 strace 原文。每阶段的调用计数在 syscallSeq.stats[*].counts，可拿去复算。',
    '注意：Linux 上 `java` 进程的初始线程（tid == pid）和 HotSpot 的 main JavaThread 不是同一个 OS 线程（后者由 JVM 自己创建，tid 比 pid 大几），这一点在 Windows 侧看不到，也是 proc/thread 两边 nid 对不上号的历史原因。',
    '注意 stdout 那一帧：`write(1, "Hello, world\\n", 13) = 13` 在过滤后的序列里，是 S1 终点的内核级证据；JNI 阶段则是 4 次 mmap + 2 次 mprotect 把 libjnidemo.so 装进来，能对上 proc.maps 里那三条 r--p/r-xp/rw-p。',
    'threads 阶段用 Multi 跑：最后两条 clone3 的 stack/stack_size 就是 w1/w2 的 1MB 栈；startup 阶段的 clone3 全是 JVM 自己的 VM 级线程。',
  ].join('\n'),
};

/* ---------------- objSizes ---------------- */
function parseJol(text) {
  const out = {};
  for (const part of text.split(/^@SEC\s+/m).slice(1)) {
    const label = part.split('\n')[0].trim();
    const m = /Instance size:\s*(\d+)\s*bytes/.exec(part);
    if (!m && /UNMEASURED:/.test(part)) continue;      // recorded separately
    assert(m, `jol section "${label}" has no "Instance size"`, clip(part, 900));
    out[label] = Number(m[1]);
  }
  assert(Object.keys(out).length >= 8, `jol produced only ${Object.keys(out).length} measurable sections`, clip(text, 1500));
  return out;
}
const JOL_KEYS = ['java/lang/Object', 'Hello', 'Shapes$Circle', 'Shapes$Square', 'java/lang/String',
  'java/lang/String.value byte[12]', 'byte[0]', 'java/lang/Thread', 'java/lang/Double', 'lambda(no-capture)'];
const jolUnmeasured = {};
function parseJolSections(text) {
  const out = parseJol(text);
  for (const part of text.split(/^@SEC\s+/m).slice(1)) {
    const label = part.split('\n')[0].trim();
    const u = /UNMEASURED: (.*)/.exec(part);
    if (u && !(label in out)) jolUnmeasured[label] = u[1].trim();
  }
  return out;
}
const objSizesParsed = jolAvailable ? parseJolSections(RAW.JOL) : {};
if (jolAvailable) {
  assert(objSizesParsed['java/lang/Object'] === 16, `jol: Object is ${objSizesParsed['java/lang/Object']}B, expected 16`, clip(RAW.JOL, 1500));
  assert(objSizesParsed['Shapes$Circle'] === 24, `jol: Circle is ${objSizesParsed['Shapes$Circle']}B, expected 24 (12B header + 4B gap + double)`, clip(RAW.JOL, 1500));
}
const alloc = {};
for (const line of (RAW.ALLOC || '').split('\n')) {
  const m = /^ALLOCDIFF\|(.+)\|(\d+)\|([\d.]+)$/.exec(line);
  if (m) alloc[m[1]] = { n: Number(m[2]), perObjectB: Number(m[3]) };
}
const objSizes = {};
for (const k of JOL_KEYS) objSizes[k] = jolAvailable ? (objSizesParsed[k] ?? null) : null;
PROV.objSizes = {
  cmd: jolAvailable
    ? 'java -cp jol-core.jar:classes:jolcls --add-opens java.base/java.lang=ALL-UNNAMED JolProbe   # jol-core 0.17'
    : 'java -cp … JolProbe —— 本轮 jol 不可用',
  out: clip(RAW.JOL, 3000),
  note: [
    jolAvailable
      ? `jol 实测跑通：jar 由 curl 从 repo1.maven.org 直接取到 WSL 的 ${TMP}/jol-core.jar（不进仓库）。每个数取 ClassLayout.parseInstance(x).toPrintable() 的 "Instance size"，即含对齐填充的实际堆占用。`
      : `objSizes 全为 null：jol-core 取不到（${clip((RAW.JOL || '') + ' | ' + (objRaw.match(/jol: [^\n]*/) || [''])[0], 200)}），分配差值探针见下一条。`,
    Object.keys(alloc).length
      ? `独立交叉验证（间接法，精度受 8B 对齐限制）：一次性分配 N=${alloc['java/lang/Object']?.n} 个同类对象，用 G1 Eden 的 used 差值除以 N → ` +
        Object.entries(alloc).map(([k, v]) => `${k}≈${v.perObjectB.toFixed(1)}B`).join('、') + '。与 jol 的整数倍关系一致，但它是差值法（含 TLAB/对齐误差），所以只写在这里对账，不进 objSizes。'
      : '分配差值探针没有产出（AllocDiff 失败），无交叉验证。',
    `key 里 "java/lang/String.value byte[12]" 是 "Hello, world" 那条 String 的 value 数组（12 字节正文，实测 ${objSizes['java/lang/String.value byte[12]']}B）。`,
    `澄清一处容易读错的数：java/lang/Thread 的实测 Instance size 是 ${objSizes['java/lang/Thread']}B（jol 数出 22 个字段 + 132B 的 @Contended 对齐空隙），不是 24。jol 输出里跟 "Thread" 同行的那个 24 是 Thread.tid 的 VALUE 列（探针进程里第 24 号线程），而 "Instance size: 24 bytes" 那句属于上一节 java/lang/String；两处都不是 Thread 的尺寸。`,
    '"lambda(no-capture)" 是探针里现造的无捕获 lambda，形状与 Multi 的 r 相同但不是同一个类（Multi$$Lambda 的名字每次运行都带序号）。' +
      (jolUnmeasured['lambda(no-capture)']
        ? `jol 量不了它，值为 null，原话：${jolUnmeasured['lambda(no-capture)']}（VM 生成的 lambda 类没有字节码可回读，jol 的 parseInstance 需要类名可查）。要画这一格只能按"无捕获 lambda 类 = 16B（与 Object 同形，只有一个不可见的 target 字段位）"推演并标 inferred。`
        : `实测 ${objSizes['lambda(no-capture)']}B。`),
  ].join('\n'),
};

/* ================================================================== *
 * EMIT
 * ================================================================== */
const facts = {
  generated: {
    capturedAt: captureStamp(),
    by: 'tools/extract-facts.mjs（so/jniTable 由 tools/extract-jni.mjs 并入）',
    distro: java.distro,
    host: java.uname,
    tmp: TMP,
    pids: { helloRun: num(A.PID.trim(), 'A pid'), jniRun: proc.pid, multiRunMainTid: parseUserWorkersMainTid(RAW.C_THRLOG), bareHelloRun: num(D.PID.trim(), 'D pid'), cdsOffHelloRun: num(E.PID.trim(), 'E pid') },
    reproducibility: '重跑本脚本默认重放上一轮的原始采集（stage 输出缓存在本机临时目录，不进仓库），产出逐字节相同的 facts.js；加 --refresh 才重新量，那时 ASLR 与 PID 相关字段（proc.maps 的 start/end、线程 tid/nid、strace 的 pid、rssKb）会变，类名级字段与 heap.base=0xfc000000 不会变。',
  },
  java, cmd, mem, heap, nmt, pools, flags, threads, proc, modules, launcher, objSizes, syscallSeq, run: RUN,
  _provenance: PROV,
};
const res = writeFacts(facts);
console.log(`✓ facts.js runtime keys written (${res.bytes} bytes) — keys: ${res.keys.join(', ')}`);
console.log(`  capture     = ${MODE === 'none' ? 'no cache (--nocache)' : MODE === 'refresh' ? 'fresh (--refresh)' : 'replayed from cache'} · capturedAt ${facts.generated.capturedAt}${REPLAYED.length ? ` · ${REPLAYED.length} 个 stage 走了缓存` : ''}`);
console.log(`  nmt.total   = reserved ${nmt.total.reservedKb}KB committed ${nmt.total.committedKb}KB`);
console.log(`  nmt.Class   = classes #${nmt.Class.classes} (instance #${nmt.Class.instanceClasses} + array #${nmt.Class.arrayClasses})`);
console.log(`  heap        = ${heap.baseHex} size ${heap.sizeBytes}B region ${heap.regionSizeBytes}B coops ${heap.coopMode}`);
console.log(`  threads     = javaLevel ${threads.javaLevelCount} / nmt ${threads.nmtCount} / osTask ${threads.osTaskCount}（差集 ${JSON.stringify(threads.countReconciliation.tasksWithoutHotSpotThread)}）`);
console.log(`  proc.maps   = ${proc.maps.length} rows, base ${proc.mapsBaseHex} (${proc.baseChosen}) top ${proc.mapsTopHex}, rollup rssKb ${proc.rollup.rssKb}`);
console.log(`  labelled    = ${JSON.stringify(proc.labelled)}`);
console.log(`  objSizes    = ${jolAvailable ? 'jol: ' + JOL_KEYS.map((k) => `${k}=${objSizes[k]}`).join(' ') : 'null (jol unavailable)'}`);
console.log(`  syscallSeq  = startup ${syscallSeq.startup.length} / threads ${syscallSeq.threads.length} / jni ${syscallSeq.jni.length}`);
if (DUMP) for (const [k, v] of Object.entries(RAW)) process.stdout.write(`\n===== RAW ${k} =====\n${clip(String(v), 4000)}`);
