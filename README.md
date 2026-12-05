# LocalAvatarDecorations

A Vencord user plugin that displays Shop cosmetics for your own account on this device. It doesn't update your Discord profile, claim a Shop item, or send messages. Sharing your applied look is optional and disabled by default. Your local choices persist across restarts and are kept separately for each signed-in account.

## Quick install on Vesktop

1. Download the packaged `local-avatar-decorations.zip` and extract it to a permanent folder. The same ZIP includes the custom Vencord build, plugin source, and relay. GitHub’s automatically generated **Source code (zip)** does not include the build.
2. In **Vesktop Settings → Open Developer Settings → Vencord Location → Change**, select the extracted `dist` folder. Fully quit and reopen Vesktop.
3. In **Settings → Vencord → Plugins**, turn on **LocalAvatarDecorations** and restart. In **Edit Profile**, click the shirt icon beside **Main Profile** to open the Wardrobe.

No relay, account verification, or server setup is needed for local use. To uninstall, restore Vesktop's default Vencord location and restart. If you're on Flatpak and the selected folder turns into a temporary `/run/…` path, grant Vesktop access to the permanent folder. [Vencord installation guide](https://docs.vencord.dev/installing/#installing-your-custom-build)

## Build from source

Use Git, Node.js 22.18 or newer, and pnpm. Clone [Vencord](https://github.com/Vendicated/Vencord) and copy this project's `src/userplugins/localAvatarDecorations` folder into the checkout's `src/userplugins/` directory. From the Vencord checkout run:

```sh
pnpm install --frozen-lockfile
pnpm build --dev
```

Use the resulting `dist` folder in Vesktop as described above. The release build uses [Vencord commit `4a96887e`](https://github.com/Vendicated/Vencord/tree/4a96887e7ce14119a5f48b5cf13819fc1908ba3b). Stock Vencord builds do not include this user plugin. For Discord Desktop instead of Vesktop, use the [Vencord source injection instructions](https://docs.vencord.dev/installing/#installing-your-custom-build).

## Update the ZIP

After rebuilding Vencord, run this from the LocalAvatarDecorations checkout:

```sh
python3 scripts/package.py /path/to/Vencord/dist
```

This replaces `local-avatar-decorations.zip` in place. To update Vesktop, extract it over your existing install folder and fully restart Vesktop. To update the relay, extract the same ZIP over its existing folder and restart the relay process. Your server config, member keys, and sessions are not included in the ZIP and stay in place.

## Use it

- **Local Wardrobe.** In **Edit Profile**, click the shirt icon beside the **Main Profile** selector. You can also use **Vencord Toolbox → Open Local Wardrobe** or the plugin settings. The **Avatar** section has a searchable grid for avatar decorations, profile frames, nameplates, and profile effects. Select an item to preview it, then choose **Apply**. Select **None** in a category and apply to restore its Discord appearance. The **Reset all** trash icon clears all local overrides, and **Undo** restores the look while the Wardrobe is open.
- **Saved looks.** Open **Saved looks** in the Wardrobe header to load a look into the draft, or choose **Save current look…** to name and save the complete look, including pending selections. The **×** removes a saved copy without changing what you wear. Presets are stored per account on your device. If a saved image can’t load, the rest of the look still loads and that slot stays unchanged. If art becomes unavailable before Apply, the Wardrobe skips it and applies the remaining changes. If saving fails, the whole worn look stays unchanged.
- **Profile appearance.** In the Wardrobe, open **Profile appearance** to upload an avatar, banner, or separate background image for the profile card. The live preview shows how they layer together. Add up to eight gradient stops, pick a color for each, and drag them or use the position controls. Adjust the angle and background dimming. Turn off **Show banner** to let the gradient run through the header. When **Same gradient on both views** is on, the full profile uses one continuous surface behind both panes. Turn it off to edit the profile card and full profile separately. Changes across tabs stay in the draft until you select **Apply** in the footer. **Cancel** discards the draft. PNG, APNG, and GIF preserve animation where supported. JPG is converted to PNG. Profile images have a 2 MiB and 1024 × 1024 limit.
- **Decor presets.** Search Decor’s public collections, select a frame to preview it on your avatar, then apply it or star it. The public collections appear below favorites and recent choices in the same grid. Browsing public presets does not require a Decor login. This does not read your private Decor library or update what you wear on Decor.
- **External gallery.** Under **Avatar → Import**, open [the decoration gallery](https://discord-decoration.art/discord_avatar_decoration/). Right-click a decoration and copy its image address, then paste that address into the Wardrobe. The plugin references one public image at a time and does not import the whole site. The first link may trigger Vencord’s image-host permission dialog. If you choose Allow, fully restart Vesktop and paste the link again.
- **Display Name Style.** Open **Display Name** to pick a native Discord font, solid color or gradient, and effects such as Neon, Prism, or Glow. Hover over a font or effect to preview it, then select it. **Apply** changes how your name is drawn on this device. It doesn't rename your account and respects Discord's Display Name Styles accessibility setting.
- **Favorites.** Click the star beside Discord’s wishlist heart in the Shop. The selected variant or bundle slide appears at the front of its category in the Wardrobe, above your recent choices. Select a saved item to wear it or unstar it in the preview. Favorites survive restarts, don't equip an item automatically, and don't change the Discord wishlist.
- **From someone wearing it.** Right-click a Discord user and choose **Wear this decoration locally**. It uses their actual Discord decoration, not a local override from another mod.
- **From the Shop (including Browse).** Open an avatar decoration, nameplate, profile effect, or profile frame and click **Wear** next to the purchase area. This uses the variant or bundle slide you're viewing and keeps one selection per cosmetic type. Once applied it reads **Wearing**. You don't need to own the item, but Discord must still serve the artwork. Non-wearable purchases such as Nitro and games won't have this button.
- **From a link.** Paste a Discord decoration CDN URL, item SKU, legacy asset hash, or public Decor artwork URL in **Avatar → Import**, then choose **Preview** and **Apply**.
- **From disk.** Select **Choose PNG, APNG, or GIF** under **Avatar → Import**, preview the result, and choose **Apply**. A square transparent image works best. The limit is 2 MiB and 1024 × 1024 pixels. Animated imports follow Discord's normal avatar animation settings. Grid thumbnails and non-animating views use a still frame.

The plugin hooks Discord's avatar, nameplate, and profile rendering, as well as the Shop's item details. The Buy button is untouched. Discord updates can change these hooks. If a cosmetic works in one place but not another, open DevTools with **Ctrl + Shift + I**, filter the Console for `LocalAvatarDecorations`, and reload. Report any **patch had no effect** or **patch failed** warning, the affected cosmetic, your Vencord commit, and whether `EditUsers` or `Decor` is enabled. Shop patches can be lazy, so open the affected item's Shop details before checking them. An individual cosmetic patch failure does not disable the Wardrobe or sync.

If you installed an earlier version, replace the plugin folder in your Vencord checkout, run `pnpm build --dev` again, and fully quit and restart Vesktop.

## Verification

Run the tests directly using Node 22.18 or newer.

```sh
node tests/plugin.test.mjs
node tests/state.test.mjs
node tests/relay.test.mjs
node tests/oauth.test.mjs
node tests/listener.test.mjs
```

The display hooks matched cached Discord JavaScript, and the Shop patch matched three cached item-details builds. The resulting JavaScript passed syntax checks. The local Vencord build and type check passed. A live Discord smoke test is still needed.

## Optional Decoration Sync

People on the same relay see each other's applied wardrobe looks, including in DMs. The relay shares avatars, banners, profile backgrounds, multi-stop gradients, avatar decorations, profile frames, nameplates, profile effects, and display-name styles. It does not share favorites, history, unused items, or settings, and it never changes a Discord account.

Full-look sync needs the updated relay and plugin on both ends. Previous clients with multi-stop gradient support show the card gradient on both views and do not hide banners. Earlier full-look clients show the two endpoint colors and omit the custom background. Avatar-decoration-only builds still receive avatar decorations. When upgrading an existing relay, replace the source files and restart it with your existing configuration and sessions file. Leave the address, port, and Discord application settings unchanged. A shared gallery link is downloaded in Vesktop and sent as validated image bytes. If a link is unavailable, you can import the file instead.

### Reuse an existing HTTPS forwarder

If your provider gives you a public URL like `https://relay.example.com:41000`, use that exact URL. It must serve HTTPS **on the assigned port** and forward to your LXC's plain HTTP listener. HTTPS on the provider's homepage does not make every forwarded port HTTPS.

In the forwarder, set the upstream to `http://LXC_IP:51820`, using your container's actual IP. In `relay.env`, keep your Discord application ID and secret, and use:

```dotenv
RELAY_HOST=0.0.0.0
RELAY_PORT=51820
RELAY_PUBLIC_URL=https://relay.example.com:41000
RELAY_HTTPS_PROXY=1
```

Leave `RELAY_TLS_CERT`, `RELAY_TLS_KEY`, and `RELAY_ALLOW_HTTP` unset for this setup. Add `https://relay.example.com:41000/oauth/discord/callback` to **OAuth2 → Redirects** in Discord, replacing the example origin with the public URL above. Start the server with `node --env-file=./relay.env relay/server.mjs`, or point the command at your existing env file.

Test from outside the LXC with `curl --max-time 8 https://relay.example.com:41000/v1/info`. It should return JSON including `"mode":"discord"`. If it times out or fails the TLS handshake, the public port is not forwarding HTTPS to the relay yet. A raw game-server TCP or UDP forward is not an HTTPS terminator. The updated Vesktop client uses HTTPS to the provider and automatically signs relay requests, so the HTTP backend does not rely on reusable bearer credentials alone.

### Plain HTTP on a raw TCP forward

For a relay with no certificate or proxy, copy `relay/plain-http.env.example` to `relay.env` or edit your existing `relay.env`. Keep your Discord client ID and secret. Set the bind address and your chosen TCP port. Set the public URL to your forwarded hostname and port, or the public IP, with the explicit `http://` prefix. Remove `RELAY_TLS_CERT` and `RELAY_TLS_KEY` if you set them earlier.

```dotenv
RELAY_ALLOW_HTTP=1
RELAY_HOST=0.0.0.0
RELAY_PORT=8443
RELAY_PUBLIC_URL=http://203.0.113.10:8443
DISCORD_CLIENT_ID=replace_with_application_id
DISCORD_CLIENT_SECRET=replace_with_client_secret
```

Replace the example IP and port with your public address and port. If you connect through a hostname like `http://relay.example.com:41000`, enter that exact URL instead. The hostname must resolve to a public IP. In your Discord application under **OAuth2 → Redirects**, register the same public address with `/oauth/discord/callback` added. Discord's own authorization page still runs on Discord's HTTPS site. Start the relay and allow your chosen TCP port through your firewall.

```sh
chmod 600 relay.env
node --env-file=./relay.env relay/server.mjs
```

In **Decoration Sync**, enter the full `http://HOST:PORT` address, approve the relay host if prompted, then **Verify with Discord**. Use the updated Vesktop build, including its native main process and preload. Signing keeps the private key in Vesktop and lets the relay reject copied session identifiers on their own, changed request bodies, and replayed requests. This does not encrypt HTTP traffic, verify the server to the client, or protect sign-in and responses from active interception. The relay continues to validate the same narrow set of decoration data.

### Host a public relay

Copy and extract the **whole ZIP** to your server. It needs Node.js 22.18 or newer and no npm packages. By default, the Node process serves plain HTTP on `127.0.0.1:8787`. For HTTPS, either enable it directly on a port you choose or keep the HTTP listener private behind a reverse proxy. The included `relay/Caddyfile.example` forwards a domain to the loopback server. Replace the example hostname with yours and follow the [Caddy HTTPS proxy guide](https://caddyserver.com/docs/quick-starts/reverse-proxy#https-from-client-to-proxy). Leave access logs disabled if you don't want connection logs at the proxy.

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications). It doesn't need a bot or to be installed in any Discord server.
2. In the application's **OAuth2** settings, add the exact redirect URI `https://decors.example.com/oauth/discord/callback`, using your own HTTPS hostname and port.
3. From the extracted project directory, create a private config and edit its three values. Use the same HTTPS origin as the redirect, but without the path or trailing slash. Keep the Discord client secret on the host.

   ```sh
   cp -n relay/public.env.example relay.env
   chmod 600 relay.env
   nano relay.env
   node --env-file=./relay.env relay/server.mjs
   ```

Public mode doesn't use `members.json`. If you're upgrading from the old relay, stop the old process and start this command instead. A friend doesn't need to be enrolled. Each friend verifies their own Discord account once per relay session. Relay sessions last up to 30 days and survive server restarts. Explicitly disconnecting revokes your session when the relay is reachable. A fresh verification replaces that account's previous session on the same relay. A maximum of 32 accounts can share looks at once. The optional `RELAY_PORT` changes the listening port and `RELAY_SESSIONS` changes the session-file path. Update the server and clients together for this release. The sync API uses GET to read and POST to set, renew, or clear a look.

### Listen directly on a custom port

If you already have a trusted certificate and key for the host or IP people will connect to, add these values to `relay.env`. This replaces the reverse proxy. Pick any available TCP port and update your Discord redirect URI to match.

```dotenv
RELAY_HOST=0.0.0.0
RELAY_PORT=8443
RELAY_TLS_CERT=/path/to/fullchain.pem
RELAY_TLS_KEY=/path/to/privkey.pem
```

Set `RELAY_PUBLIC_URL` to the matching public HTTPS address, such as `https://decors.example.com:8443`. Friends can enter `decors.example.com:8443` in Vesktop. If they use an IP instead, the certificate must be valid for that IP. Start the server with the same `node --env-file=./relay.env relay/server.mjs` command, then allow your chosen TCP port through your firewall. Certs are not generated automatically. After renewal, send the relay process `SIGHUP` on Unix to reload the files, or restart it. For proxy mode, omit the TLS paths and leave the bind address on loopback.

### Join

1. Fully restart Vesktop, then open **Settings → Vencord → Plugins → LocalAvatarDecorations → Decoration Sync**.
2. Enter the relay's address and select **Connect**. Include `http://` when using plain HTTP. If Vencord asks to allow connections to that host, approve only the host you expect, then fully quit and restart Vesktop. The address is remembered.
3. Click **Verify with Discord** and authorize in your browser using the same account as Vesktop. Return to Vesktop. Verification connects without uploading your look. Turn on **Share my look** to share your applied wardrobe look with everyone on that relay. You can turn sharing off without disconnecting.

### Private key mode

To keep a relay invite-only, omit `RELAY_PUBLIC_URL` and start it the original way. Create a key for each friend's numeric Discord user ID, give it to them privately, and restart after changing membership.

```sh
node relay/member.mjs issue <DISCORD_USER_ID>
node relay/server.mjs
```

Private clients see the key field after selecting **Connect**. The `issue` command rotates an existing key and `node relay/member.mjs revoke <DISCORD_USER_ID>` removes one. The private relay uses `members.json` or the file named in `RELAY_MEMBERS`.

### Data and limits

The relay has no analytics or per-request logs. It stores one current look per sharing member in memory. An offline publisher's look expires after 60 seconds without renewal, and a server restart clears all published looks. Public mode holds Discord IDs, hashed relay session identifiers, and their expiration dates on disk. HTTP mode also stores client public signing keys. It asks Discord for the `identify` scope only and doesn't retain Discord access or refresh tokens. The server rejects unsupported HTTP methods, unexpected look fields, and compressed request bodies. Each image is limited to 2 MiB, 1024 × 1024 pixels, and a bounded animation budget. The relay never fetches a user-provided artwork URL. The host can see the data shared with it, so connect only to a relay you trust.

License: GPL-3.0-or-later.
