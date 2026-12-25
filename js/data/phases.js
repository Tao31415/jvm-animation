// 18 个阶段的边界（spec:impl §一）。target 是设计文档 §五 的帧预算，不是当前帧数。
// 阶段顺序 = index.html 里 steps/*.js 的加载顺序 = 帧表里 phase 出现的顺序，V1 逐条对账。

(function () {
  'use strict';
  var JVM = window.JVM = window.JVM || {};

  JVM.PHASES = [
    { key: 'launch',    label: 'launch 进程装载',   scene: 'startup', target: 18, file: 'Hello.java' },
    { key: 'meminit',   label: 'meminit 内存子系统', scene: 'startup', target: 28, file: 'Hello.java' },
    { key: 'bootstrap', label: 'bootstrap 引导类',  scene: 'startup', target: 22, file: 'Hello.java' },
    { key: 'runhello',  label: 'run Hello.main',    scene: 'startup', target: 42, file: 'Hello.java' },
    { key: 's2-load',   label: 'S2 五个类解析',     scene: 'shapes',  target: 22, file: 'Shapes.java' },
    { key: 's2-layout', label: 'S2 字段与表布局',   scene: 'shapes',  target: 20, file: 'Shapes.java' },
    { key: 's2-run',    label: 'S2 动态分派',       scene: 'shapes',  target: 38, file: 'Shapes.java' },
    { key: 's2-end',    label: 'S2 两目标对照',     scene: 'shapes',  target: 8,  file: 'Shapes.java' },
    { key: 's3-thread', label: 'S3 lambda 与线程对象', scene: 'multi', target: 14, file: 'Multi.java' },
    { key: 's3-start',  label: 'S3 start0 到 clone', scene: 'multi',  target: 22, file: 'Multi.java' },
    { key: 's3-inter',  label: 'S3 两线程交错',     scene: 'multi',   target: 32, file: 'Multi.java' },
    { key: 's3-join',   label: 'S3 join 与唤醒',    scene: 'multi',   target: 10, file: 'Multi.java' },
    { key: 's3-safep',  label: 'S3 GC 安全点',      scene: 'multi',   target: 4,  file: 'Multi.java' },
    { key: 's4-load',   label: 'S4 dlopen',         scene: 'jni',     target: 18, file: 'JniDemo.java' },
    { key: 's4-bind',   label: 'S4 名字捆绑',       scene: 'jni',     target: 14, file: 'JniDemo.java' },
    { key: 's4-call',   label: 'S4 跨 JNI 边界',    scene: 'jni',     target: 16, file: 'JniDemo.java' },
    { key: 's4-env',    label: 'S4 JNIEnv 函数表',  scene: 'jni',     target: 14, file: 'JniDemo.java' },
    { key: 's4-return', label: 'S4 返回值回 Java',  scene: 'jni',     target: 10, file: 'JniDemo.java' }
  ];

  JVM.TOTAL_TARGET = 352;

  JVM.phaseOf = function (key) {
    for (var i = 0; i < JVM.PHASES.length; i++) if (JVM.PHASES[i].key === key) return JVM.PHASES[i];
    return null;
  };

  JVM.phaseIndex = function (key) {
    for (var i = 0; i < JVM.PHASES.length; i++) if (JVM.PHASES[i].key === key) return i;
    return -1;
  };

  // from/to 由帧表反推，避免这里和 steps/*.js 失配
  JVM.phaseRange = function (key) {
    var from = -1, to = -1;
    for (var i = 0; i < JVM.STEPS.length; i++) {
      if (JVM.STEPS[i].phase === key) { if (from < 0) from = i; to = i; }
    }
    return from < 0 ? null : { from: from, to: to };
  };

  JVM.anchorOf = function (key) {
    for (var i = 0; i < JVM.STEPS.length; i++) {
      if (JVM.STEPS[i].phase === key && JVM.STEPS[i].anchor) return JVM.STEPS[i];
    }
    return null;
  };

  JVM.STEPS = JVM.STEPS || [];
  JVM.FACTS = window.JVM_FACTS || null;
  JVM.SOURCES = window.JVM_SOURCES || null;
})();
