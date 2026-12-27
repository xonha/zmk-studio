# plu.nz keymap editor

An unofficial fork of [ZMK Studio](https://github.com/zmkfirmware/zmk-studio),
published as a static web app at <https://zmk.plu.nz>. It is not affiliated with
or endorsed by the ZMK project.

## GitHub sync

Sign in with GitHub from the GitHub button in the header, then choose a ZMK
config repository, branch, `.keymap` file and workflow. After saving to the
keyboard, the changed keys and layer names are written into the keymap file and
committed; the rest of the file is left as it was. The first commit shows a diff
to confirm. "Sync now" does the same for what is already saved on the keyboard,
and "Build firmware" starts the chosen workflow (it needs a `workflow_dispatch`
trigger).

### Sign-in

The sign-in uses a GitHub App, which only reaches the repositories you install
it on. A small Worker (`worker/`) handles `/auth/*`, because exchanging and
renewing tokens needs the app's client secret. It has no database.

| What | Where |
| --- | --- |
| Client secret | Worker secret, never sent to the browser |
| Refresh token, and a copy of the access token | `__Host-`, HttpOnly, SameSite cookies |
| Access token | the page's memory; sent only to `api.github.com` |
| Repository, branch, paths, approved targets | localStorage (no secrets) |

"Sign out" revokes the access token and deletes the cookies. The desktop (Tauri)
build has no Worker and therefore no GitHub sync.

### Your own GitHub App

For another deployment, create a GitHub App with:

- Callback URLs `https://<your host>/auth/callback` (first) and
  `http://localhost:5180/auth/callback`.
- "Expire user authorization tokens" and "Request user authorization (OAuth)
  during installation" on; webhook off.
- Repository permissions: Contents and Actions, read and write.

Put its client ID and your origin in `wrangler.jsonc` (`vars`, and change
`routes` and `account_id`), and its URL name in `src/github/config.ts`. Generate
a client secret and set it as below.

Limits of this version:

- Adding, removing or reordering layers is not committed.
- Files written for ZMK v0.3. With more than one physical layout, only the
  layouts shipped in ZMK's `app/dts/layouts` can be told apart; anything
  uncertain is refused and nothing is committed.

## Run

```sh
npm ci
npm run dev
```

GitHub sign-in also needs the Worker, in a second terminal:

```sh
npm run build                     # once: wrangler wants dist/ to exist
cp .dev.vars.example .dev.vars    # then add the client secret in an editor
npx wrangler dev --ip 127.0.0.1 --port 8787
```

Open <http://localhost:5180>; Vite forwards `/auth/` to the Worker. Restart
`wrangler dev` after changing `.dev.vars`.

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
npx wrangler secret put GITHUB_CLIENT_SECRET   # once; prompts for the value
```

## License

Apache 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
