const products = {
  quality_pack: {
    key: "quality_pack",
    title: "Quality Pack",
    productInfo: "Quality Pack",
    amount: "249.00",
    variantGid: "gid://shopify/ProductVariant/45898338500691",
    downloadUrlEnv: "QUALITY_PACK_DOWNLOAD_URL"
  },
  fml_pack: {
    key: "fml_pack",
    title: "Fml Pack",
    productInfo: "Fml Pack",
    amount: "49.00",
    variantGid: "gid://shopify/ProductVariant/45918963236947",
    downloadUrlEnv: "FML_PACK_DOWNLOAD_URL"
  }
};

export function identifyProduct(body) {
  const productInfo = String(body?.productinfo ?? "")
    .trim()
    .toLowerCase();

  const rawAmount = String(body?.amount ?? "").trim();

  if (!/^\d+(\.\d{1,2})?$/.test(rawAmount)) {
    throw new Error("Invalid payment amount");
  }

  const amount = Number(rawAmount);

  const buttonIds = {
    "114457291": "quality_pack",
    "114503066": "fml_pack"
  };

  const buttonMatch = productInfo.match(
    /^paid with buttonid (\d+)$/
  );

  let product;

  if (buttonMatch) {
    product = products[buttonIds[buttonMatch[1]]];
  } else {
    product = Object.values(products).find(
      item => item.productInfo.toLowerCase() === productInfo
    );
  }

  if (!product || Number(product.amount) !== amount) {
    throw new Error("PayU product description or amount does not match");
  }

  return product;
}

export function getDownloadUrl(productKey) {
  const product = products[productKey];
  if (!product) throw new Error("Unknown product key");

  const url = process.env[product.downloadUrlEnv];
  if (!url) throw new Error(`${product.downloadUrlEnv} is not configured`);
  return url;
}

export function getProductCatalog() {
  return Object.values(products).map(({ key, title, productInfo, amount, variantGid, downloadUrlEnv }) => ({
    key, title, productInfo, amount, variantGid, downloadUrlEnv
  }));
}
