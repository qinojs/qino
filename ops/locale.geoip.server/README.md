# locale.geoip.server

Answers other apps which country an IP address is in. The table (~5 MB) is held here once, instead of
in every app; it is the one of [locale.geoip](../../module/locale.geoip/), with its source and updates.

The other app, with `locale.geoip` installed:

```ts
await app.settings["locale.geoip"].server("https://ops.example.com/");
await app.settings["locale.geoip"].source("server");
```

`POST <app>/locale.geoip.server` with a JSON list of up to 5000 addresses gives the list of their
countries, `null` where unknown. While the table loads after a start, the answer is a 503.

There is no key: the data is public. Who should not reach it is up to the web server in front.
