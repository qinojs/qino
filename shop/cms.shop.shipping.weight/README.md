# cms.shop.shipping.weight

A delivery provider (`weight.<tariff>`). `shop_shipping_rate` holds the price per country, tariff
and weight limit; a parcel costs the cheapest rate its weight does not exceed, one heavier than every rate the
heaviest in proportion. `shop_shipping_free` ships for free from an amount of goods, in the currency
of the country. A tariff is
offered where it has rates for the country; what the customer reads is cms.shop's `labels`.
