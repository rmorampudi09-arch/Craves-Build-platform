package in.craves.order.delivery;

import java.nio.ByteBuffer;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Chefs cook at home, so a customer's map must never show, or let anyone work out, where a kitchen really is. */
final class KitchenPrivacy {
    private static final double PIN_METRES = 100;
    /**
     * Rider positions and road points this close to the pin are hidden. The circle is around the pin, not the kitchen: the
     * edge of a circle around the kitchen would give its centre away. 300 m reaches 200 m past the kitchen on every side.
     */
    private static final double HIDDEN_METRES = 300;
    private static final double METRES_PER_DEGREE = 111_195;

    private KitchenPrivacy() {
    }

    record Point(double latitude, double longitude) {
    }

    /**
     * Where customers see the kitchen: always the same spot for one kitchen, in a direction only the salt gives.
     * shortcut: the spot can fall in a lake or on a railway, pick a second direction when a real kitchen's pin does.
     */
    static Point pin(UUID kitchenId, UUID salt, Point kitchen) {
        byte[] digest = sha256(ByteBuffer.allocate(32)
            .putLong(salt.getMostSignificantBits()).putLong(salt.getLeastSignificantBits())
            .putLong(kitchenId.getMostSignificantBits()).putLong(kitchenId.getLeastSignificantBits()).array());
        double turn = Integer.toUnsignedLong(ByteBuffer.wrap(digest).getInt()) / (double) (1L << 32);
        return move(kitchen, PIN_METRES, turn * 2 * Math.PI);
    }

    static boolean hidden(Point pin, Point point) {
        return metres(pin, point) < HIDDEN_METRES;
    }

    /** The road from the last point near the pin onwards; null when nothing drawable is left or the path cannot be read. */
    static String pathOutside(Point pin, String polyline) {
        List<Point> points = decode(polyline);
        int start = 0;
        for (int i = 0; i < points.size(); i++) {
            if (hidden(pin, points.get(i))) {
                start = i + 1;
            }
        }
        return points.size() - start < 2 ? null : encode(points.subList(start, points.size()));
    }

    static double metres(Point a, Point b) {
        double north = (b.latitude() - a.latitude()) * METRES_PER_DEGREE;
        double east = (b.longitude() - a.longitude()) * METRES_PER_DEGREE * Math.cos(Math.toRadians(a.latitude()));
        return Math.hypot(north, east);
    }

    static Point move(Point from, double metres, double angle) {
        return new Point(
            from.latitude() + metres * Math.cos(angle) / METRES_PER_DEGREE,
            from.longitude() + metres * Math.sin(angle) / (METRES_PER_DEGREE * Math.cos(Math.toRadians(from.latitude()))));
    }

    /** Encoded polyline with five decimals, as the rider feed sends it; empty when it is missing or broken. */
    private static List<Point> decode(String polyline) {
        List<Point> points = new ArrayList<>();
        if (polyline == null) {
            return points;
        }
        long[] at = new long[2];
        int index = 0;
        while (index < polyline.length()) {
            for (int axis = 0; axis < 2; axis++) {
                long value = 0;
                int shift = 0;
                int part;
                do {
                    if (index >= polyline.length() || shift > 30) {
                        return List.of();
                    }
                    part = polyline.charAt(index++) - 63;
                    if (part < 0 || part > 63) {
                        return List.of();
                    }
                    value |= (long) (part & 0x1f) << shift;
                    shift += 5;
                } while (part >= 0x20);
                at[axis] += (value & 1) == 1 ? ~(value >> 1) : value >> 1;
            }
            points.add(new Point(at[0] / 1e5, at[1] / 1e5));
        }
        return points;
    }

    private static String encode(List<Point> points) {
        StringBuilder text = new StringBuilder();
        long latitude = 0;
        long longitude = 0;
        for (Point point : points) {
            long nextLatitude = Math.round(point.latitude() * 1e5);
            long nextLongitude = Math.round(point.longitude() * 1e5);
            append(text, nextLatitude - latitude);
            append(text, nextLongitude - longitude);
            latitude = nextLatitude;
            longitude = nextLongitude;
        }
        return text.toString();
    }

    private static void append(StringBuilder text, long step) {
        long value = step < 0 ? ~(step << 1) : step << 1;
        while (value >= 0x20) {
            text.append((char) ((0x20 | (value & 0x1f)) + 63));
            value >>= 5;
        }
        text.append((char) (value + 63));
    }

    private static byte[] sha256(byte[] input) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(input);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
