package in.craves.catalog.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import in.craves.catalog.config.CatalogDiscoveryProperties;
import in.craves.catalog.exception.ApiException;
import in.craves.catalog.service.DiscoveryCriteria.MenuItemSort;
import in.craves.catalog.web.ApiDtos.FoodType;
import in.craves.catalog.web.ApiDtos.SpiceLevel;
import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;

class NearbyDiscoveryServiceCriteriaValidationTest {
    private NearbyDiscoveryService service;

    @BeforeEach
    void setUp() {
        CatalogDiscoveryProperties properties = new CatalogDiscoveryProperties();
        properties.setMaxQueryRadiusMeters(50_000);
        properties.setMaxPageSize(100);
        service = new NearbyDiscoveryService(new JdbcTemplate(), properties, org.mockito.Mockito.mock(in.craves.catalog.finance.CatalogFinanceEligibility.class));
    }

    @Test
    void searchWordsBecomePrefixesAndTypedSyntaxIsDropped() {
        assertThat(NearbyDiscoveryService.prefixTsQuery("chi")).isEqualTo("'chi':*");
        assertThat(NearbyDiscoveryService.prefixTsQuery("  Chicken   cur ")).isEqualTo("'Chicken':* & 'cur':*");
        assertThat(NearbyDiscoveryService.prefixTsQuery("dal-rice & (50%) | !x:* 'a\\")).isEqualTo("'dal':* & 'rice':* & '50':* & 'x':* & 'a':*");
        assertThat(NearbyDiscoveryService.prefixTsQuery("\u0C1A\u0C3F\u0C15\u0C46")).isEqualTo("'\u0C1A\u0C3F\u0C15\u0C46':*");
        assertThat(NearbyDiscoveryService.prefixTsQuery("&|!'")).isEmpty();
    }

    @Test
    void springSelectsJdbcTemplateConstructor() {
        try (AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext()) {
            CatalogDiscoveryProperties properties = new CatalogDiscoveryProperties();
            context.registerBean(JdbcTemplate.class, () -> org.mockito.Mockito.mock(JdbcTemplate.class));
            context.registerBean(CatalogDiscoveryProperties.class, () -> properties);
            context.registerBean(in.craves.catalog.finance.CatalogFinanceEligibility.class, () -> org.mockito.Mockito.mock(in.craves.catalog.finance.CatalogFinanceEligibility.class));
            context.register(NearbyDiscoveryService.class);
            context.refresh();

            assertThat(context.getBean(NearbyDiscoveryService.class)).isNotNull();
        }
    }

    @Test
    void rejectsSearchQueryAboveTechnicalLimitBeforeDatabaseAccess() {
        ApiException exception = catchThrowableOfType(
            () -> discover(new DiscoveryCriteria("a".repeat(121), null, null, null, null, null, null)),
            ApiException.class
        );

        assertThat(exception.getCode()).isEqualTo("SEARCH_QUERY_TOO_LONG");
    }

    @Test
    void rejectsCategoryAboveSchemaLimitBeforeDatabaseAccess() {
        ApiException exception = catchThrowableOfType(
            () -> discover(new DiscoveryCriteria(null, "a".repeat(81), null, null, null, null, null)),
            ApiException.class
        );

        assertThat(exception.getCode()).isEqualTo("CATEGORY_TOO_LONG");
    }

    @Test
    void rejectsNegativeMinimumPriceBeforeDatabaseAccess() {
        ApiException exception = catchThrowableOfType(
            () -> discover(new DiscoveryCriteria(null, null, null, new BigDecimal("-0.01"), null, null, null)),
            ApiException.class
        );

        assertThat(exception.getCode()).isEqualTo("INVALID_MIN_PRICE");
    }

    @Test
    void rejectsInvertedPriceRangeBeforeDatabaseAccess() {
        ApiException exception = catchThrowableOfType(
            () -> discover(
                new DiscoveryCriteria(
                    null,
                    null,
                    FoodType.VEG,
                    new BigDecimal("300"),
                    new BigDecimal("200"),
                    null,
                    null
                )
            ),
            ApiException.class
        );

        assertThat(exception.getCode()).isEqualTo("INVALID_PRICE_RANGE");
    }

    @Test
    void rejectsNonPositivePreparationTimeBeforeDatabaseAccess() {
        ApiException exception = catchThrowableOfType(
            () -> discover(new DiscoveryCriteria(null, null, null, null, null, 0, SpiceLevel.MILD)),
            ApiException.class
        );

        assertThat(exception.getCode()).isEqualTo("INVALID_PREPARATION_TIME");
    }

    @Test
    void rejectsAnEmptyTooLongOrBrokenDishListBeforeDatabaseAccess() {
        List<UUID> tooMany = Stream.generate(UUID::randomUUID).limit(101).toList();
        for (List<UUID> ids : List.of(List.<UUID>of(), tooMany, Arrays.asList(UUID.randomUUID(), null))) {
            ApiException exception = catchThrowableOfType(
                () -> discover(new DiscoveryCriteria(null, null, null, null, null, null, null, ids)),
                ApiException.class
            );

            assertThat(exception.getCode()).isEqualTo("INVALID_MENU_ITEM_IDS");
        }
    }

    private void discover(DiscoveryCriteria criteria) {
        service.discoverMenuItems(
            new BigDecimal("17.4483"),
            new BigDecimal("78.3915"),
            5000,
            criteria,
            MenuItemSort.DISTANCE_ASC,
            0,
            20
        );
    }
}
