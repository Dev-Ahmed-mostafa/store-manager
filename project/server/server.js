// Note: the camelCase is used for variables and functions.
const express = require("express");
const fs = require("fs").promises;
const path = require("path");

const app = express();
const serverPort = process.env.PORT || 3000;

const serverDir = __dirname;
const dataDir = path.join(serverDir, "data");
const dataFile = path.join(dataDir, "store.json");
const indexFile = path.join(serverDir, "index.html");

app.use(express.json());
app.use(express.static(serverDir, { index: false }));

app.get("/", async (req, res) => {
    try {
        await fs.access(indexFile);
        res.sendFile(indexFile);
    } catch {
        res.status(404).send("ملف index.html غير موجود داخل مجلد server");
    }
});

const initialStoreState = {
    products: [],
    cart: []
};

async function ensureStoreFile() {
    await fs.mkdir(dataDir, { recursive: true });
    try {
        await fs.access(dataFile);
    } catch {
        await fs.writeFile(dataFile, JSON.stringify(initialStoreState, null, 2), "utf8");
    }
}

async function readStore() {
    await ensureStoreFile();
    const rawContent = await fs.readFile(dataFile, "utf8");
    const parsedData = JSON.parse(rawContent);
    return {
        products: Array.isArray(parsedData.products) ? parsedData.products : [],
        cart: Array.isArray(parsedData.cart) ? parsedData.cart : []
    };
}

async function writeStore(storeData) {
    await ensureStoreFile();
    await fs.writeFile(dataFile, JSON.stringify(storeData, null, 2), "utf8");
}

function normalizeDiscount(rawDiscount) {
    if (rawDiscount === "" || rawDiscount === null || rawDiscount === undefined) {
        return 0;
    }
    const parsedDiscount = Number(String(rawDiscount).replace("%", "").trim());
    if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0 || parsedDiscount > 100) {
        return null;
    }
    return parsedDiscount;
}

function calculateFinalPrice(orgPrice, discountPercent, explicitCurrPrice) {
    if (discountPercent > 0) {
        const discountedPrice = orgPrice - (orgPrice * discountPercent) / 100;
        return Number(Math.max(0, discountedPrice).toFixed(2));
    }
    if (Number.isFinite(explicitCurrPrice) && explicitCurrPrice >= 0) {
        return Number(explicitCurrPrice.toFixed(2));
    }
    return Number(orgPrice.toFixed(2));
}

app.get("/api/products", async (req, res) => {
    try {
        const storeData = await readStore();
        res.json({ products: storeData.products });
    } catch (err) {
        res.status(500).json({ error: "تعذر قراءة المنتجات من السيرفر" });
    }
});

app.post("/api/products", async (req, res) => {
    try {
        const {
            prodName,
            prodDesc,
            productOrgPrice,
            productCurrPrice,
            prodDiscount,
            prodStock
        } = req.body;

        const cleanName = String(prodName || "").trim();
        const cleanDesc = String(prodDesc || "").trim();
        const orgPrice = Number(productOrgPrice);
        const rawCurrPrice = Number(productCurrPrice);
        const stockCount = Number(prodStock);
        const discountPercent = normalizeDiscount(prodDiscount);

        if (!cleanName || !cleanDesc) {
            return res.status(400).json({ error: "اسم المنتج ووصفه مطلوبان" });
        }

        if (!Number.isFinite(orgPrice) || orgPrice <= 0) {
            return res.status(400).json({ error: "السعر قبل الخصم يجب أن يكون رقمًا أكبر من صفر" });
        }

        if (discountPercent === null) {
            return res.status(400).json({ error: "نسبة الخصم يجب أن تكون بين 0 و 100" });
        }

        if (!Number.isInteger(stockCount) || stockCount < 0) {
            return res.status(400).json({ error: "الكمية المتاحة يجب أن تكون رقمًا صحيحًا غير سالب" });
        }

        const finalCurrPrice = calculateFinalPrice(orgPrice, discountPercent, rawCurrPrice);

        const storeData = await readStore();
        const isDuplicate = storeData.products.some(
            prodItem => prodItem.prodName.toLowerCase() === cleanName.toLowerCase()
        );

        if (isDuplicate) {
            return res.status(409).json({ error: "هذا المنتج موجود بالفعل" });
        }

        const nextProdId =
            storeData.products.reduce((maxId, prodItem) => Math.max(maxId, Number(prodItem.prodId) || 0), 0) + 1;

        const newProduct = {
            prodId: nextProdId,
            prodName: cleanName,
            prodDesc: cleanDesc,
            productOrgPrice: Number(orgPrice.toFixed(2)),
            productCurrPrice: finalCurrPrice,
            prodDiscount: discountPercent,
            prodStock: stockCount
        };

        storeData.products.push(newProduct);
        await writeStore(storeData);

        res.status(201).json({ product: newProduct, products: storeData.products });
    } catch (err) {
        res.status(500).json({ error: "حدث خطأ أثناء إضافة المنتج" });
    }
});

app.delete("/api/products/:prodId", async (req, res) => {
    try {
        const prodId = Number(req.params.prodId);
        if (!Number.isInteger(prodId) || prodId <= 0) {
            return res.status(400).json({ error: "معرف المنتج غير صالح" });
        }

        const storeData = await readStore();
        const exists = storeData.products.some(prodItem => Number(prodItem.prodId) === prodId);

        if (!exists) {
            return res.status(404).json({ error: "المنتج غير موجود" });
        }

        storeData.products = storeData.products.filter(prodItem => Number(prodItem.prodId) !== prodId);
        storeData.cart = storeData.cart.filter(cartItem => Number(cartItem.prodId) !== prodId);

        await writeStore(storeData);
        res.json({ products: storeData.products, cart: storeData.cart });
    } catch (err) {
        res.status(500).json({ error: "تعذر حذف المنتج" });
    }
});

app.delete("/api/products", async (req, res) => {
    try {
        const storeData = await readStore();
        storeData.products = [];
        storeData.cart = [];
        await writeStore(storeData);
        res.json({ products: storeData.products, cart: storeData.cart });
    } catch (err) {
        res.status(500).json({ error: "تعذر حذف جميع المنتجات" });
    }
});

app.get("/api/cart", async (req, res) => {
    try {
        const storeData = await readStore();
        res.json({ cart: storeData.cart });
    } catch (err) {
        res.status(500).json({ error: "تعذر جلب السلة" });
    }
});

app.post("/api/cart", async (req, res) => {
    try {
        const prodId = Number(req.body.prodId);
        if (!Number.isInteger(prodId) || prodId <= 0) {
            return res.status(400).json({ error: "معرف المنتج غير صالح" });
        }

        const storeData = await readStore();
        const targetProduct = storeData.products.find(prodItem => Number(prodItem.prodId) === prodId);

        if (!targetProduct) {
            return res.status(404).json({ error: "المنتج غير موجود" });
        }

        const countInCart = storeData.cart.filter(cartItem => Number(cartItem.prodId) === prodId).length;
        if (targetProduct.prodStock <= countInCart) {
            return res.status(400).json({ error: "الكمية المطلوبة غير متوفرة في المخزون" });
        }

        const nextCartId =
            storeData.cart.reduce((maxId, cartItem) => Math.max(maxId, Number(cartItem.prodCartId) || 0), 0) + 1;

        const newCartItem = {
            prodCartId: nextCartId,
            prodId: targetProduct.prodId,
            prodName: targetProduct.prodName,
            prodDesc: targetProduct.prodDesc,
            prodDiscount: targetProduct.prodDiscount,
            productOrgPrice: targetProduct.productOrgPrice,
            productCurrPrice: targetProduct.productCurrPrice
        };

        storeData.cart.push(newCartItem);
        await writeStore(storeData);

        res.status(201).json({ item: newCartItem, cart: storeData.cart });
    } catch (err) {
        res.status(500).json({ error: "تعذر إضافة المنتج إلى السلة" });
    }
});

app.delete("/api/cart/:prodCartId", async (req, res) => {
    try {
        const prodCartId = Number(req.params.prodCartId);
        if (!Number.isInteger(prodCartId) || prodCartId <= 0) {
            return res.status(400).json({ error: "معرف عنصر السلة غير صالح" });
        }

        const storeData = await readStore();
        const exists = storeData.cart.some(cartItem => Number(cartItem.prodCartId) === prodCartId);

        if (!exists) {
            return res.status(404).json({ error: "العنصر غير موجود في السلة" });
        }

        storeData.cart = storeData.cart.filter(cartItem => Number(cartItem.prodCartId) !== prodCartId);
        await writeStore(storeData);

        res.json({ cart: storeData.cart });
    } catch (err) {
        res.status(500).json({ error: "تعذر إزالة العنصر من السلة" });
    }
});

app.post("/api/cart/:prodCartId/checkout", async (req, res) => {
    try {
        const prodCartId = Number(req.params.prodCartId);
        if (!Number.isInteger(prodCartId) || prodCartId <= 0) {
            return res.status(400).json({ error: "معرف عنصر السلة غير صالح" });
        }

        const storeData = await readStore();
        const targetCartItem = storeData.cart.find(cartItem => Number(cartItem.prodCartId) === prodCartId);

        if (!targetCartItem) {
            return res.status(404).json({ error: "العنصر غير موجود في السلة" });
        }

        const targetProduct = storeData.products.find(
            prodItem => Number(prodItem.prodId) === Number(targetCartItem.prodId)
        );
        if (!targetProduct || targetProduct.prodStock <= 0) {
            return res.status(400).json({ error: "المنتج نفد من المخزون" });
        }

        targetProduct.prodStock -= 1;
        storeData.cart = storeData.cart.filter(cartItem => Number(cartItem.prodCartId) !== prodCartId);

        await writeStore(storeData);
        res.json({
            message: `تم شراء "${targetCartItem.prodName}" بنجاح`,
            products: storeData.products,
            cart: storeData.cart
        });
    } catch (err) {
        res.status(500).json({ error: "تعذر إتمام عملية الشراء" });
    }
});

app.listen(serverPort, () => {
    console.log(`Server running at http://localhost:${serverPort}`);
});
