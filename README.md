# MIKKU STORE: PayU Button → Shopify → automatic digital delivery

Node.js/Express backend for Render, MongoDB, Shopify Admin GraphQL, and Resend.

## Important PayU integration detail

"PayU Button" can refer to different PayU products and callback formats. This backend supports two documented hash formats:

- `PAYU_WEBHOOK_MODE=classic`: standard PayU callback hash using the merchant SALT.
- `PAYU_WEBHOOK_MODE=payment_links`: Payment Links webhook hash using `CLIENT_SECRET`.

Do not guess the mode. Confirm the exact product in your PayU dashboard or with PayU support. The generated button's integration snippet and a sample successful callback (with secrets and personal data redacted) are needed to confirm the correct mode and fields. Never send merchant key, salt, client secret, or API tokens.

PayU standard callback reverse hash is based on:
`SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key`

Payment Links uses `CLIENT_SECRET` instead of SALT. The code uses the configured mode.

## 1. Configure the PayU button

Create the button in the PayU dashboard for the exact Shopify digital product. Set the amount to the current Shopify product price. Configure the successful payment notification/webhook URL as:

`https://YOUR-RENDER-SERVICE.onrender.com/api/webhooks/payu`

If the button allows custom UDF fields, set UDF1 to the configured `EXPECTED_UDF1` value (default example: `QUALITY-PACK`). Set the product description to exactly `EXPECTED_PRODUCTINFO`.

Use the PayU-generated button snippet on the Shopify product page. Do not put merchant salt, client secret, or hash-generation code in Liquid/browser JavaScript. Browser success redirects are not proof of payment.

## 2. Shopify setup

Create a Shopify custom app and grant the Admin API scope `write_orders`. Use an offline Admin API access token. The app/user must be permitted to mark orders as paid. Copy the product's **variant GID** into `SHOPIFY_VARIANT_GID`.

The product must be configured as a digital/non-physical product in Shopify. The backend creates the order only after verified PayU success, then calls `orderMarkAsPaid`.

Shopify docs:
- https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderCreate
- https://shopify.dev/docs/api/admin-graphql/latest/mutations/orderMarkAsPaid

## 3. Digital delivery

This implementation emails a download link through Resend. Verify your sender domain in Resend and set `DELIVERY_FROM_EMAIL`. Set `PRODUCT_DOWNLOAD_URL` to the actual download page/file URL.

For production, prefer a per-customer, expiring download link rather than a public permanent file URL. If you use Shopify Digital Downloads or another delivery app, confirm that API-created orders trigger that app's delivery workflow before relying on it.

## 4. Deploy to Render

1. Push this folder to a private GitHub repository.
2. In Render, create a **Web Service** from the repository.
3. Runtime: Node. Build command: `npm install`. Start command: `npm start`.
4. Add all required variables from `.env.example` in Render Environment.
5. Add `INTERNAL_ADMIN_TOKEN` as a long random secret.
6. Add a MongoDB Atlas database or use your MongoDB provider, then set `MONGODB_URI`.
7. Deploy and verify `https://YOUR-RENDER-SERVICE.onrender.com/health` returns `{"ok":true}`.
8. Register the HTTPS webhook URL in the PayU dashboard and select successful payment events.

## 5. Environment variables

Copy `.env.example` to `.env` for local testing. Never commit `.env`.

Set `EXPECTED_AMOUNT` to the exact live price in INR. This starter is configured as a single-product button flow. If you add more products, extend the product mapping and validate the amount and variant against a server-side catalog instead of accepting product IDs from the browser.

## 6. Test checklist

- Test-mode payment success: valid signature, expected amount, expected product reference.
- Failed and pending payments must not create Shopify orders or send delivery email.
- Duplicate webhook must not create a second order.
- Wrong amount, wrong product reference, wrong merchant key, and invalid hash must be rejected.
- Verify Shopify order is marked paid and delivery email arrives.
- Test email delivery failure and inspect `/admin/failed-payments` using the `x-admin-token` header.
- Reconcile any `processing_error` record before manually retrying. Do not delete payment records to force a retry.

## 7. Important limitation in this starter

MongoDB's unique transaction index prevents duplicate initial processing. For production-grade automatic retries across failures between Shopify order creation and MongoDB status update, add a durable job/lease state machine and reconcile by PayU transaction ID in Shopify before retrying. Do not blindly replay `orderCreate`, or duplicate orders may be created.
