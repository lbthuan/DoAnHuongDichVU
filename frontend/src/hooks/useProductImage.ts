import { useEffect, useSyncExternalStore } from 'react';
import { ImageSourcePropType } from 'react-native';
import { productImage as bundledProductImage } from '../constants/productImages';
import { inventoryService } from '../services/api/inventoryService';

const imageCache = new Map<string, string | null>();
const pendingImages = new Map<string, Promise<string | null>>();
const imageListeners = new Map<string, Set<() => void>>();

const notifyImageChanged = (sku: string) => {
  imageListeners.get(sku)?.forEach((listener) => listener());
};

const subscribeToImage = (sku: string, listener: () => void) => {
  const listeners = imageListeners.get(sku) ?? new Set<() => void>();
  listeners.add(listener);
  imageListeners.set(sku, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) imageListeners.delete(sku);
  };
};

export const cacheProductImage = (sku: string, mimeType: string, base64: string) => {
  imageCache.set(sku, `data:${mimeType};base64,${base64}`);
  notifyImageChanged(sku);
};

const loadProductImage = (sku: string): Promise<string | null> => {
  const cached = imageCache.get(sku);
  if (cached !== undefined) return Promise.resolve(cached);

  const pending = pendingImages.get(sku);
  if (pending) return pending;

  const request = inventoryService
    .getProductImage(sku)
    .then((image) => {
      const uri = image ? `data:${image.mimeType};base64,${image.base64}` : null;
      if (!imageCache.has(sku)) {
        imageCache.set(sku, uri);
        notifyImageChanged(sku);
      }
      return imageCache.get(sku) ?? null;
    })
    .finally(() => pendingImages.delete(sku));

  pendingImages.set(sku, request);
  return request;
};

export const useProductImage = (sku: string): ImageSourcePropType | undefined => {
  const bundled = bundledProductImage(sku);
  const remoteUri = useSyncExternalStore(
    (listener) => subscribeToImage(sku, listener),
    () => imageCache.get(sku),
    () => undefined
  );

  useEffect(() => {
    if (!sku || bundled || remoteUri !== undefined) return;
    void loadProductImage(sku)
      .then((uri) => {
        if (!imageCache.has(sku)) {
          imageCache.set(sku, uri);
          notifyImageChanged(sku);
        }
      })
      .catch(() => undefined);
  }, [bundled, remoteUri, sku]);

  if (remoteUri) return { uri: remoteUri };
  return bundled;
};
