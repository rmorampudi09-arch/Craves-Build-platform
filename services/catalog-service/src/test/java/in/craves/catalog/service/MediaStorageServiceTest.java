package in.craves.catalog.service;

import com.azure.storage.blob.BlobClient;
import com.azure.storage.blob.BlobContainerClient;
import in.craves.catalog.config.CatalogStorageProperties;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

class MediaStorageServiceTest {
    @Test void photosUseTheConfiguredContainerNotTheRootContainer() {
        var properties = new CatalogStorageProperties();
        properties.setEndpointValue("DefaultEndpointsProtocol=https;AccountName=stcravesmediatest;AccountKey="
            + Base64.getEncoder().encodeToString(new byte[32])
            + ";EndpointSuffix=core.windows.net;BlobEndpoint=https://stcravesmediatest.blob.core.windows.net/"); // as az CLI prints it
        properties.setMediaContainer("media");

        assertEquals("https://stcravesmediatest.blob.core.windows.net/media", new MediaStorageService(properties).publicBaseUrl());
    }

    @Test void aReplacedOrDeletedKitchenPhotoRemovesOnlyTheBlobOfItsOwnPublicUrl() {
        var properties = new CatalogStorageProperties();
        properties.setPublicMediaBaseUrl("https://media.craves.example/");
        var storage = spy(new MediaStorageService(properties));
        doNothing().when(storage).deleteQuietly(anyString());

        storage.deleteByPublicUrl("https://media.craves.example/public/kitchens/k1/chef/abc-me.png");
        verify(storage).deleteQuietly("public/kitchens/k1/chef/abc-me.png");

        storage.deleteByPublicUrl("https://elsewhere.example/public/kitchens/k1/chef/abc-me.png");
        storage.deleteByPublicUrl(null);
        verify(storage, times(1)).deleteQuietly(anyString());
    }

    @Test void sharedChefAvatarsAreNeverDeleted() {
        var properties = new CatalogStorageProperties();
        properties.setPublicMediaBaseUrl("https://media.craves.example/");
        var storage = spy(new MediaStorageService(properties));
        doNothing().when(storage).deleteQuietly(anyString());

        storage.deleteByPublicUrl("https://media.craves.example/public/chef-avatars/chef-avatar-04.jpg");
        verify(storage, never()).deleteQuietly(anyString());
    }

    @Test void chefAvatarUrlUsesThePublicMediaBase() {
        var properties = new CatalogStorageProperties();
        properties.setPublicMediaBaseUrl("https://media.craves.example/");
        var storage = new MediaStorageService(properties);

        assertEquals("https://media.craves.example/public/chef-avatars/chef-avatar-04.jpg", storage.chefAvatarUrl("chef-avatar-04"));
    }

    @Test void everyStoredPhotoIsCleanedAndAnUnreadableOneIsA400() {
        byte[] broken = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE1, 0x7F, 0x7F, 1, 2};
        in.craves.catalog.exception.ApiException error = org.junit.jupiter.api.Assertions.assertThrows(
            in.craves.catalog.exception.ApiException.class, () -> MediaStorageService.publishable(broken, "image/jpeg"));
        org.junit.jupiter.api.Assertions.assertEquals(400, error.getStatus());
        org.junit.jupiter.api.Assertions.assertEquals("PHOTO_UNREADABLE", error.getCode());
    }

    private MediaStorageService storageWith(BlobClient blob) {
        var properties = new CatalogStorageProperties();
        properties.setPublicMediaBaseUrl("https://media.craves.example/");
        var storage = spy(new MediaStorageService(properties));
        var container = mock(BlobContainerClient.class);
        when(container.getBlobClient("public/dishes/a.png")).thenReturn(blob);
        doReturn(container).when(storage).buildContainerClient();
        return storage;
    }

    @Test void deleteRemovesTheBlobAndSaysWhetherItWasThere() {
        var blob = mock(BlobClient.class);
        when(blob.deleteIfExists()).thenReturn(true, false);
        var storage = storageWith(blob);

        assertTrue(storage.delete("public/dishes/a.png"));
        assertFalse(storage.delete("public/dishes/a.png")); // already gone is not an error: a retry is safe
    }

    @Test void deleteLetsAStorageFailureThrowSoErasureCanBeRetried() {
        var blob = mock(BlobClient.class);
        when(blob.deleteIfExists()).thenThrow(new IllegalStateException("storage down"));

        assertThrows(IllegalStateException.class, () -> storageWith(blob).delete("public/dishes/a.png"));
    }

    @Test void ownedBlobNameIsTheOneRuleForUrlsOfThisStoreAndNeverASharedAvatar() {
        var properties = new CatalogStorageProperties();
        properties.setPublicMediaBaseUrl("https://media.craves.example/");
        properties.setMediaContainer("media");
        var storage = new MediaStorageService(properties);

        assertEquals("public/kitchens/k1/chef/abc.png", storage.ownedBlobName("https://media.craves.example/public/kitchens/k1/chef/abc.png"));
        assertNull(storage.ownedBlobName("https://media.craves.example/public/chef-avatars/chef-avatar-04.jpg"));
        assertNull(storage.ownedBlobName("https://elsewhere.example/public/kitchens/k1/chef/abc.png"));
        assertNull(storage.ownedBlobName(null));
        assertEquals("public/dishes/a.png", storage.ownedBlobName("media", "public/dishes/a.png"));
        assertNull(storage.ownedBlobName("old-account-container", "public/dishes/a.png"));
        assertNull(storage.ownedBlobName("media", "public/chef-avatars/chef-avatar-04.jpg"));
    }

    @Test void aWebPThatIsNotOneIsA400ButARealOnePasses() {
        byte[] html = "<html><script>alert(1)</script></html>".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        in.craves.catalog.exception.ApiException error = org.junit.jupiter.api.Assertions.assertThrows(
            in.craves.catalog.exception.ApiException.class, () -> MediaStorageService.publishable(html, "image/webp"));
        org.junit.jupiter.api.Assertions.assertEquals("PHOTO_UNREADABLE", error.getCode());

        byte[] webp = "RIFF\0\0\0\0WEBPVP8 ".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1);
        assertEquals("image/webp", MediaStorageService.publishable(webp, "image/webp").contentType());
        // Extended WebP whose flags declare EXIF: it would be published with the camera's GPS, so it is refused.
        byte[] withExif = "RIFF\0\0\0\0WEBPVP8X\n\0\0\0\u0008\0\0\0".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1);
        assertThrows(in.craves.catalog.exception.ApiException.class, () -> MediaStorageService.publishable(withExif, "image/webp"));
    }
}
