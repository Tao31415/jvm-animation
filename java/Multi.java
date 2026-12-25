public class Multi {
    static final Object LOCK = new Object();
    static int counter;

    public static void main(String[] args) throws Exception {
        Runnable r = () -> { for (int i = 0; i < 3; i++) { synchronized (LOCK) { counter++; } } };
        Thread t1 = new Thread(r, "w1");
        Thread t2 = new Thread(r, "w2");
        t1.start(); t2.start();
        t1.join();  t2.join();
        System.out.println(counter);
    }
}
