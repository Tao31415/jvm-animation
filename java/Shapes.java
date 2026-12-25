public class Shapes {
    interface Resolvable { String tag(); }

    static abstract class Shape implements Resolvable {
        abstract double area();
        String describe() { return "shape:" + tag(); }
    }

    static class Circle extends Shape {
        double r;
        Circle(double r) { this.r = r; }
        double area() { return 3.14159 * r * r; }
        public String tag() { return "circle"; }
    }

    static class Square extends Shape {
        double side;
        Square(double s) { side = s; }
        double area() { return side * side; }
        public String tag() { return "square"; }
    }

    static void print(Shape s) { System.out.println(s.describe() + " " + s.area()); }

    public static void main(String[] args) {
        Shape[] arr = { new Circle(2.0), new Square(3.0) };
        for (Shape s : arr) print(s);
    }
}
