# plu.nz keymap editor

An unofficial fork of [ZMK Studio](https://github.com/zmkfirmware/zmk-studio),
published as a static web app at <https://zmk.plu.nz>. It is not affiliated with
or endorsed by the ZMK project.

## Run

```sh
npm ci
npm run dev
```

## Build

```sh
npm run build
```

The site is written to `dist/`.

## Deploy

The site is served by Cloudflare Workers static assets, configured in
`wrangler.jsonc`. With access to the Cloudflare account:

```sh
npx wrangler login
npm run build
npx wrangler deploy
```

## License

Apache 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
