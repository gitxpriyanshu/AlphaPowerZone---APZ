# SMS and WhatsApp templates

The backend sends these through MSG91. Each one must be **approved first** (SMS: on the DLT portal and in
MSG91; WhatsApp: in MSG91 → WhatsApp → Templates, which submits it to Meta). After approval, put the
template's name/id in the matching setting on the server. A message whose setting is empty is simply
not sent (and logged as SKIPPED).

Keep the **number and order of the variables exactly as below**: the code fills `{{1}}`, `{{2}}`, … in this order.
Wording can be changed, as long as Meta/DLT approve it.

## SMS: login code (DLT) → `MSG91_OTP_TEMPLATE_ID`

Category: Transactional / Service implicit. Register the same text on your DLT portal (with your
6-character sender ID), then add it in MSG91 and copy the MSG91 template id.

```text
##var1## is your AlphaPowerZone login code. It is valid for 5 minutes. Do not share it with anyone.
```

The code is sent as `var1` (also as `VAR1`, `otp` and `OTP`, so `##otp##` works too).

## WhatsApp (category: Utility, language: English `en`)

Customers get these only if they ticked "Send order updates on WhatsApp" at checkout.

### Order confirmed (prepaid) → `WA_TPL_ORDER_CONFIRMED`

```text
Hi {{1}}, thank you for shopping with AlphaPowerZone! Your order #{{2}} of {{3}} is confirmed.
Track it here: {{4}}
```

1 first name · 2 order number · 3 amount (₹) · 4 tracking link

### COD confirmation → `WA_TPL_COD_CONFIRM`

```text
Hi {{1}}, we received your Cash on Delivery order #{{2}} for {{3}}.
Please confirm it so we can ship it right away: {{4}}
If you did not place this order, you can cancel it from the same link.
```

1 first name · 2 order number · 3 amount (₹) · 4 confirm/cancel link

### Shipped → `WA_TPL_ORDER_SHIPPED`

```text
Hi {{1}}, your order #{{2}} has been shipped with {{3}} (AWB {{4}}).
Track it here: {{5}}
```

1 first name · 2 order number · 3 courier · 4 AWB number · 5 tracking link

### Delivered → `WA_TPL_ORDER_DELIVERED`

```text
Hi {{1}}, your order #{{2}} has been delivered. We hope you love it! Reply here if anything is wrong.
```

1 first name · 2 order number

### Cancelled → `WA_TPL_ORDER_CANCELLED`

```text
Hi {{1}}, your order #{{2}} has been cancelled. If you paid online, the refund will reach your original payment method in 5–7 business days.
```

1 first name · 2 order number

### Cart reminder (Marketing category) → `WA_TPL_CART_REMINDER`

Sent only to customers who switched on **WhatsApp offers** in Profile → Messages (that is the opt-in Meta requires for marketing messages). Submit it in the **Marketing** category, not Utility.

```text
Hi {{1}}, you left {{2}} item(s) worth {{3}} in your APZ cart. They're saved for you: {{4}}
Reply STOP to stop these messages.
```

1 first name · 2 number of items · 3 cart total (e.g. ₹2,499) · 4 cart link

### Back in stock (Utility category) → `WA_TPL_BACK_IN_STOCK`

Sent once, only to a customer who pressed **Notify me** on an out-of-stock item and typed their WhatsApp number.

```text
Good news: {{1}} is back in stock at APZ. Stock is limited, order here: {{2}}
```

1 product name with option (e.g. "Running Shoe, Size 9") · 2 product link

## Settings summary

| Setting | What |
| --- | --- |
| `MSG91_AUTHKEY` | MSG91 → Authkey |
| `MSG91_OTP_TEMPLATE_ID` | Approved SMS template id for login codes |
| `MSG91_WA_NUMBER` | Your WhatsApp Business number in MSG91, with 91, e.g. `919876543210` |
| `WA_TPL_*` | Approved WhatsApp template names (above) |
| `WA_TPL_LANGUAGE` | Template language code, default `en` |
