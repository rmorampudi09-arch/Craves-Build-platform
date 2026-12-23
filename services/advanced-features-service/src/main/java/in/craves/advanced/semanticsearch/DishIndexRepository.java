package in.craves.advanced.semanticsearch;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** The stored half of the dish index, so a restart does not pay for the embeddings again. */
@Repository
class DishIndexRepository {
    /** What the index holds of a dish: hashes of its fields and of the text its embedding was made from (null = no embedding). */
    record Stored(String contentHash, String textHash) { }

    /** textHash belongs to the text as it is now; embedding is null when there is none (yet). */
    record IndexedDish(UUID id, String kitchenName, String itemName, String description, String category, String foodType, String spiceLevel,
                       Long pricePaise, double latitude, double longitude, String contentHash, String textHash, float[] embedding) { }

    private static final String COLUMNS = "dish_id, kitchen_name, item_name, description, category, food_type, spice_level, price_paise, latitude, "
            + "longitude, content_hash, text_hash, embedding";
    private final JdbcTemplate jdbc;

    DishIndexRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    Map<UUID, Stored> stored() {
        Map<UUID, Stored> out = new HashMap<>();
        jdbc.query("SELECT dish_id, content_hash, text_hash FROM adv_semantic_search.dish", rs -> {
            out.put(rs.getObject("dish_id", UUID.class), new Stored(rs.getString("content_hash"), rs.getString("text_hash")));
        });
        return out;
    }

    List<IndexedDish> read(Collection<UUID> ids) {
        return jdbc.query("SELECT " + COLUMNS + " FROM adv_semantic_search.dish WHERE dish_id = ANY(CAST(? AS uuid[]))", DishIndexRepository::dish,
                (Object) ids.toArray(UUID[]::new));
    }

    /** A dish without a new embedding keeps the one it has, with the hash of the text that one was made from. */
    void write(List<IndexedDish> dishes, Map<UUID, float[]> embeddings) {
        jdbc.batchUpdate("INSERT INTO adv_semantic_search.dish AS d (" + COLUMNS + ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,CAST(? AS real[])) "
                        + "ON CONFLICT (dish_id) DO UPDATE SET kitchen_name = EXCLUDED.kitchen_name, item_name = EXCLUDED.item_name, "
                        + "description = EXCLUDED.description, category = EXCLUDED.category, food_type = EXCLUDED.food_type, "
                        + "spice_level = EXCLUDED.spice_level, price_paise = EXCLUDED.price_paise, latitude = EXCLUDED.latitude, "
                        + "longitude = EXCLUDED.longitude, content_hash = EXCLUDED.content_hash, "
                        + "text_hash = coalesce(EXCLUDED.text_hash, d.text_hash), embedding = coalesce(EXCLUDED.embedding, d.embedding)",
                dishes.stream().map(d -> {
                    float[] embedding = embeddings.get(d.id());
                    return new Object[] {d.id(), d.kitchenName(), d.itemName(), d.description(), d.category(), d.foodType(), d.spiceLevel(),
                            d.pricePaise(), d.latitude(), d.longitude(), d.contentHash(), embedding == null ? null : d.textHash(), embedding};
                }).toList());
    }

    void remove(Collection<UUID> ids) {
        jdbc.update("DELETE FROM adv_semantic_search.dish WHERE dish_id = ANY(CAST(? AS uuid[]))", (Object) ids.toArray(UUID[]::new));
    }

    private static IndexedDish dish(ResultSet rs, int i) throws SQLException {
        float[] embedding = null;
        if (rs.getArray("embedding") != null) {
            Float[] numbers = (Float[]) rs.getArray("embedding").getArray();
            embedding = new float[numbers.length];
            for (int n = 0; n < numbers.length; n++) embedding[n] = numbers[n];
        }
        return new IndexedDish(rs.getObject("dish_id", UUID.class), rs.getString("kitchen_name"), rs.getString("item_name"), rs.getString("description"),
                rs.getString("category"), rs.getString("food_type"), rs.getString("spice_level"), rs.getObject("price_paise", Long.class),
                rs.getDouble("latitude"), rs.getDouble("longitude"), rs.getString("content_hash"), rs.getString("text_hash"), embedding);
    }
}
