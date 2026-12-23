# Smart search and Ask Craves: our own dish index

Smart search (M19, `/api/v1/advanced/semantic-search/dishes`) and Ask Craves (M20, `/api/v1/advanced/ai-search/dishes`) look dishes up in our own index inside `advanced`, then ask Catalog which of them are sold and deliverable at that place right now. The index only decides the order; Catalog decides what is shown. When the index is off, empty or failing, or finds nothing, both search Catalog's text as they did before.

There is no search service to buy or run. (Azure refused to create Azure AI Search on this subscription on 23 Dec 2026, in two regions.)

- **Filling**: every 10 minutes one replica reads every dish on sale from Catalog, writes what changed to the table `adv_semantic_search.dish` and removes what is gone. Only new or changed texts are sent to the embedding model.
- **Searching**: every replica keeps the whole table in memory and looks for changes every 30 seconds. After a restart it reads the table and pays for no embedding again.
- **Order**: the words count first (dish name, then category, then description and kitchen name; one wrong letter is forgiven in names and categories), and closeness in meaning orders the dishes that have them when embeddings are on.

The table can be emptied at any time: the next run fills it again.

## Before you start

- `catalog` must run a build that has `GET /api/v1/catalog/internal/menu-items` (deploy `catalog` first, then `advanced`: `deploy-container-apps.md`).
- `advanced` must have `CRAVES_INTERNAL_SERVICE_SECRET`, with the same value as `catalog`.
- `CRAVES_INTERNAL_AUTH_ENFORCED_PATHS` on `catalog` must not cover `/api/v1/catalog/internal/**` (it is empty by default): `advanced` sends the shared key, not a signed caller token.
- The table comes with `advanced` itself (semantic-search migration V2).

## Settings on the `advanced` app

| Variable | Value |
|---|---|
| `CRAVES_ADV_CATALOG_INTERNAL_ORIGIN` | switches the index on. Catalog's address inside the environment: `https://<catalog fqdn>` (below), or `http://catalog` |
| `CRAVES_ADV_SEARCH_EMBEDDINGS_URL` | optional: `https://aoai-craves-prod.openai.azure.com/openai/v1/embeddings` |
| `CRAVES_ADV_SEARCH_EMBEDDINGS_KEY` | optional, secret reference: a key of `aoai-craves-prod` |
| `CRAVES_ADV_SEARCH_EMBEDDINGS_MODEL` | optional: the deployment's name, `text-embedding-3-small` by default |

With embeddings, search also finds dishes by meaning ("something light for a fever"). Without them it matches words, filters and distance only, and everything else works the same. They can be added later: the next run embeds every dish.

The text that goes to the model is dish names, categories and descriptions, and the words people search for; no name, phone, address or account goes with it. If the deployment is of type Global Standard, Azure may process it outside India. Use a `text-embedding-3` model: the service asks for 512 numbers per text, which older models refuse.

Ask Craves also needs its chat model, or it answers 503 `AI_SEARCH_NOT_CONFIGURED`:

| Variable | Value |
|---|---|
| `CRAVES_ADV_AI_SEARCH_URL` | `https://aoai-craves-prod.openai.azure.com/openai/v1/chat/completions` |
| `CRAVES_ADV_AI_SEARCH_MODEL` | `vision` (the deployment's name) |
| `CRAVES_ADV_AI_SEARCH_KEY_HEADER` | `api-key` |
| `CRAVES_ADV_AI_SEARCH_KEY` | secret reference: the same Azure OpenAI key |

The key is stored as the secret `azure-openai-key` on the app (since 23 Dec 2026; the original is `craves-search-embeddings-key` in Key Vault `kv-craves-cae6fb`):

```bash
RG=rg-craves-prod
CATALOG=$(az containerapp show -g $RG -n catalog --query properties.configuration.ingress.fqdn -o tsv)
az containerapp update -g $RG -n advanced -o none --set-env-vars \
  CRAVES_ADV_CATALOG_INTERNAL_ORIGIN=https://$CATALOG \
  CRAVES_ADV_SEARCH_EMBEDDINGS_URL=https://aoai-craves-prod.openai.azure.com/openai/v1/embeddings \
  CRAVES_ADV_SEARCH_EMBEDDINGS_KEY=secretref:azure-openai-key \
  CRAVES_ADV_AI_SEARCH_URL=https://aoai-craves-prod.openai.azure.com/openai/v1/chat/completions \
  CRAVES_ADV_AI_SEARCH_MODEL=vision \
  CRAVES_ADV_AI_SEARCH_KEY_HEADER=api-key \
  CRAVES_ADV_AI_SEARCH_KEY=secretref:azure-openai-key
```

`az containerapp update` makes a new revision with the same image. Write the new settings into the archived app definition too, or the next person who applies it removes them.

## Check it

1. The first fill starts within a minute after the app is up:

   ```bash
   az containerapp logs show -g $RG -n advanced --tail 300 --format text | grep -i -E 'dish index|embeddings'
   ```

   Expected: `Dish index: <n> dishes on sale, <n> written, 0 removed`. The run after that says `0 written` when nothing changed.
2. In the database of `advanced`: `SELECT count(*), count(embedding) FROM adv_semantic_search.dish;` gives the dishes in the index, and those that can be found by meaning.
3. A search near a kitchen:

   ```bash
   curl -s "https://api.craves.in/api/v1/advanced/semantic-search/dishes?q=veg%20paneer%20under%20200&latitude=17.44&longitude=78.39&radiusMeters=10000"
   ```

   Expected: `plan.foodType` is `VEG`, `plan.maxPricePaise` is `20000`, and every dish has `foodType` `VEG`.
4. A spelling mistake (`q=panner`) finds paneer dishes, even without embeddings. Catalog's own search finds none, so this shows that the index answers.
5. With embeddings: `q=something%20light%20for%20a%20fever` finds a few light dishes when the menu has any, and `q=qwzx` finds none. Meaning is used only when no dish has the words and at least 20 dishes on sale have an embedding (`MENU_FOR_MEANING` in `DishRanking`; on the live menu of 5 dishes, `fish` and `zzzz` found Chicken alfam). Until then only words find dishes, and it starts by itself when the menu has grown. A dish is then shown when it is at least 0.08 closer to the search than the average dish of the whole menu (`ABOVE_AVERAGE` in `DishRanking`), and never more than 10 of them. One fixed similarity did not work: on 23 Dec 2026, 38 searches on 20 dishes gave right dishes 0.22 to 0.61 and wrong ones up to 0.46. With this rule about 4 of 5 dishes shown were right, and about 4 of 10 right dishes were found. Raise the number when odd dishes appear, lower it when good ones are missing.

| Log line | Meaning |
|---|---|
| `Dish index fill stopped ... Catalog's dish feed answered HTTP 403` / `404` | the internal secret differs from `catalog`'s / `catalog` is too old, or the address does not reach it |
| `Dish index fill stopped ... is missing or not usable` | `CRAVES_INTERNAL_SERVICE_SECRET` or `CRAVES_ADV_CATALOG_INTERNAL_ORIGIN` is wrong |
| `Dish index fill stopped ... is not answering` | no answer from Catalog's address: check the address, or wait for the next run |
| `Dish index fill stopped` with the name of an error | usually the database; batches that were already saved stay saved |
| `Dish index could not be read` | the database did not answer; searches go on with the copy in memory |
| `Search embeddings settings are incomplete or invalid` | the address is not `https://`, or the key is missing |
| `Search embeddings answered HTTP 401` / `429` | wrong key / the deployment's limit per minute; dishes go in without a meaning and the next run adds it |

No line at all: `CRAVES_ADV_CATALOG_INTERNAL_ORIGIN` is not set. Searches, answers and keys are never logged.

## Switch it off

```bash
az containerapp update -g $RG -n advanced -o none --remove-env-vars CRAVES_ADV_CATALOG_INTERNAL_ORIGIN
```

Both searches go back to Catalog's text search as soon as the new revision runs; the everyday filters ("veg", "under 200") stay. If it stays off, empty the table too (`TRUNCATE adv_semantic_search.dish;`): it holds where each kitchen is, and nothing removes a closed kitchen from it while the index is off. Removing only `CRAVES_ADV_SEARCH_EMBEDDINGS_URL` keeps the index and stops the embedding calls.

## Cost and size

| What | Cost |
|---|---|
| The index | nothing extra: it runs in `advanced` and its database |
| Embeddings (`text-embedding-3-small`) | 0.02 to 0.03 US dollars for a million tokens (Azure's price list for Central India, 23 Dec 2026, before tax): a few thousand dishes cost less than one cent, once; after that only changed texts and people's searches |

Every replica holds about 6 KB of memory a dish, so 30 MB for 5,000 dishes. A search looks at every dish. Measured on a laptop with made-up dishes, without the call to the embedding model: 4 ms for 5,000 dishes and 18 ms for 20,000; a search of eleven unknown words, the slowest kind, 43 ms and 320 ms. So this is fine up to about 10,000 dishes; beyond that, move the search to pgvector or a search service.
