import { config } from '../config/index.js';
export function createReceiptStorageClient(customConfig = {}) {
  const base = customConfig.internalApiUrl || config.internalApiUrl;
  const token = customConfig.internalApiToken || config.internalApiToken;
  return {
    async getObject(key) {
      if (customConfig.mockObjects?.[key]) return customConfig.mockObjects[key];
      if (typeof key !== "string" || !/^[a-f0-9-]{36}$/i.test(key)) throw new Error("Invalid private receipt identifier");
      const res = await fetch(base + "/receipts/" + encodeURIComponent(key), {
        headers: {
          Authorization: "Bearer " + token
        },
        redirect: "error",
        signal: AbortSignal.timeout(20000)
      });
      if (!res.ok) throw new Error("Receipt retrieval failed: HTTP " + res.status);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error("Invalid receipt size");
      return {
        bytes,
        contentType: res.headers.get("content-type").split(";")[0]
      };
    }
  };
}
