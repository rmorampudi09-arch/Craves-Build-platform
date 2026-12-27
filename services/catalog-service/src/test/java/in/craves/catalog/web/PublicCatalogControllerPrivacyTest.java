package in.craves.catalog.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import in.craves.catalog.config.PublicCatalogPrivacyProperties;
import in.craves.catalog.service.CatalogService;
import in.craves.catalog.service.PublicMenuBatchResolveService;
import in.craves.catalog.web.ApiDtos.DiscoveryRadiusResponse;
import in.craves.catalog.web.ApiDtos.FoodType;
import in.craves.catalog.web.ApiDtos.KitchenProfileResponse;
import in.craves.catalog.web.ApiDtos.KitchenStatus;
import in.craves.catalog.web.ApiDtos.MenuItemImageResponse;
import in.craves.catalog.web.ApiDtos.MenuItemResponse;
import in.craves.catalog.web.ApiDtos.MenuItemStatus;
import in.craves.catalog.web.ApiDtos.PublicKitchenDiscoveryResponse;
import in.craves.catalog.web.ApiDtos.PublicKitchenSummaryResponse;
import in.craves.catalog.web.ApiDtos.SocialLinks;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class PublicCatalogControllerPrivacyTest {
    private final CatalogService catalogService = mock(CatalogService.class);
    private final PublicMenuBatchResolveService batchResolveService = mock(PublicMenuBatchResolveService.class);
    private PublicCatalogPrivacyProperties privacyProperties;
    private PublicCatalogController controller;

    @BeforeEach
    void setUp() {
        privacyProperties = new PublicCatalogPrivacyProperties();
        privacyProperties.setPrivacyEnforcementEnabled(true);
        controller = new PublicCatalogController(catalogService, batchResolveService, privacyProperties);
    }

    @Test
    void publicKitchenDetailExcludesIdentityContactAddressAndExactCoordinatesWhenActivated() {
        UUID kitchenId = UUID.randomUUID();
        when(catalogService.getPublicKitchen(kitchenId)).thenReturn(kitchen(kitchenId));
        var response = controller.getKitchen(kitchenId);
        assertThat(response.id()).isEqualTo(kitchenId);
        assertThat(response.identityId()).isNull();
        assertThat(response.areaName()).isEqualTo("Kukatpally");
        assertThat(response.city()).isEqualTo("Hyderabad");
        assertThat(response.phoneNumber()).isNull();
        assertThat(response.addressLine1()).isNull();
        assertThat(response.postalCode()).isNull();
        assertThat(response.latitude()).isNull();
        assertThat(response.longitude()).isNull();
    }

    @Test
    void stagedDisabledModePreservesLegacyKitchenContractUntilOrderIsMigrated() {
        UUID kitchenId = UUID.randomUUID();
        KitchenProfileResponse legacy = kitchen(kitchenId);
        when(catalogService.getPublicKitchen(kitchenId)).thenReturn(legacy);
        privacyProperties.setPrivacyEnforcementEnabled(false);
        var response = controller.getKitchen(kitchenId);
        assertThat(response).isSameAs(legacy);
        assertThat(response.phoneNumber()).isEqualTo("+919999999999");
        assertThat(response.addressLine1()).isEqualTo("12-3-45 Private House");
    }

    @Test
    void publicDiscoveryKeepsDistanceButRedactsExactCoordinates() {
        UUID kitchenId = UUID.randomUUID();
        when(catalogService.discoverKitchens(null, null, "Hyderabad", null, null)).thenReturn(
            new PublicKitchenDiscoveryResponse(
                new DiscoveryRadiusResponse("Hyderabad", "DEFAULT", BigDecimal.TEN, BigDecimal.valueOf(15)),
                List.of(new PublicKitchenSummaryResponse(
                    kitchenId, "Kitchen", "Display", "Description", "Madhapur", "Hyderabad",
                    new BigDecimal("17.44"), new BigDecimal("78.39"), new BigDecimal("2.30"), 5,
                    "https://media.example/public/chef-avatars/chef-avatar-04.jpg",
                    List.of("https://media.example/public/kitchens/k/kitchen/1.jpg")
                ))
            )
        );
        var response = controller.discoverKitchens(null, null, "Hyderabad", null, null);
        assertThat(response.kitchens().getFirst().latitude()).isNull();
        assertThat(response.kitchens().getFirst().longitude()).isNull();
        assertThat(response.kitchens().getFirst().distanceKm()).isEqualByComparingTo("2.30");
        assertThat(response.kitchens().getFirst().chefPhotoUrl())
            .isEqualTo("https://media.example/public/chef-avatars/chef-avatar-04.jpg");
        assertThat(response.kitchens().getFirst().kitchenPhotoUrls())
            .containsExactly("https://media.example/public/kitchens/k/kitchen/1.jpg");
    }

    @Test
    void publicMenuImageRedactsBlobStorageCoordinates() {
        UUID kitchenId = UUID.randomUUID();
        UUID itemId = UUID.randomUUID();
        MenuItemImageResponse image = new MenuItemImageResponse(
            UUID.randomUUID(), itemId, "private-container", "internal/blob/name.jpg", "image/jpeg", 1000,
            "https://cdn.example/menu.jpg", 0, true, Instant.now()
        );
        MenuItemResponse item = new MenuItemResponse(
            itemId, kitchenId, "Pappu Annam", "Home style", "Lunch", FoodType.VEG,
            BigDecimal.valueOf(120), "INR", 1, 20, null, 500, false, true,
            MenuItemStatus.ACTIVE, List.of(image), Instant.now(), Instant.now()
        );
        when(catalogService.getPublicMenuItem(itemId)).thenReturn(item);
        MenuItemResponse response = controller.getMenuItem(itemId);
        assertThat(response.images().getFirst().blobContainer()).isNull();
        assertThat(response.images().getFirst().blobName()).isNull();
        assertThat(response.images().getFirst().publicUrl()).isEqualTo("https://cdn.example/menu.jpg");
    }

    private static KitchenProfileResponse kitchen(UUID kitchenId) {
        return new KitchenProfileResponse(
            kitchenId, UUID.randomUUID(), "Ravi Home Kitchen", "Ravi Inti Vantalu",
            "Telugu home food", "+919999999999", "chef@example.com", "12-3-45 Private House",
            "Private Lane", "Private Landmark", "Kukatpally", "Hyderabad", "Telangana", "500072",
            new BigDecimal("17.4948"), new BigDecimal("78.3996"), KitchenStatus.ACTIVE,
            Instant.now(), Instant.now(),
            "https://cdn.example/chef.jpg", "https://cdn.example/kitchen.jpg",
            List.of("https://cdn.example/kitchen.jpg", "https://cdn.example/kitchen-2.jpg"), List.of("Andhra"), List.of("Kondapur"),
            new SocialLinks("https://instagram.com/ravi", null, null, null), true, 30,
            "12345678901234"
        );
    }

    @Test
    void publicKitchenKeepsStorefrontFieldsButNeverTheChefsOrderSettings() {
        UUID kitchenId = UUID.randomUUID();
        when(catalogService.getPublicKitchen(kitchenId)).thenReturn(kitchen(kitchenId));
        var response = controller.getKitchen(kitchenId);
        assertThat(response.chefPhotoUrl()).isEqualTo("https://cdn.example/chef.jpg");
        assertThat(response.kitchenPhotoUrl()).isEqualTo("https://cdn.example/kitchen.jpg");
        assertThat(response.kitchenPhotoUrls()).containsExactly("https://cdn.example/kitchen.jpg", "https://cdn.example/kitchen-2.jpg");
        assertThat(response.cuisines()).containsExactly("Andhra");
        assertThat(response.serviceAreas()).containsExactly("Kondapur");
        assertThat(response.fssaiNumber()).isEqualTo("12345678901234");
        assertThat(response.socialLinks().instagram()).isEqualTo("https://instagram.com/ravi");
        assertThat(response.autoAcceptOrders()).isNull();
        assertThat(response.defaultPrepMinutes()).isNull();
    }
}
