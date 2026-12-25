public class JniDemo {
    static { System.loadLibrary("jnidemo"); }

    private static native int    nativeAdd(int a, int b);
    private static native String nativeUpper(String s);

    public static void main(String[] args) {
        int n = nativeAdd(20, 22);
        System.out.println(nativeUpper("hello from jni") + " / " + n);
    }
}
