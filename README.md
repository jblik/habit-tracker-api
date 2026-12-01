# Habit Tracker API

F# / .NET 11 API, PostgreSQL archive, Evolve migrations, and Scriptable heatmap widgets.
Habits are created and configured exclusively through the authenticated API. The database starts empty.
Screen Time, Apple Reminders, Home Assistant, and Immich are not used.

## Build

```sh
nix build
```

Or use the installed .NET 11 SDK:

```sh
dotnet restore --locked-mode
dotnet build --no-restore
```

There is no test suite. JavaScript syntax can be checked with:

```sh
node --input-type=module --check < 'scriptable/Habit Tracker.js'
```

After changing NuGet dependencies, update both lock files:

```sh
dotnet restore --force-evaluate
nix build .#default.fetch-deps --out-link /tmp/htapi-fetch-deps
/tmp/htapi-fetch-deps nix/deps.json
```

## NixOS deployment

Import this flake's module and enable the service:

```nix
{
  inputs.habit-tracker-api = {
    url = "git+ssh://forgejo@git.steenblik.ch:2222/jblik/habit-tracker-api.git?ref=feature/habit-tracker-api&rev=<published-commit>";
    inputs.nixpkgs.follows = "nixpkgs";
  };
  # In the NixOS configuration:
  # imports = [ inputs.habit-tracker-api.nixosModules.default ];
  # services.habit-tracker-api.enable = true;
}
```

The module runs as the Linux user `htapi`, listens on `127.0.0.1:5182`, and connects
to the local PostgreSQL database `htapi` over `/run/postgresql` using peer authentication.
It does not create database roles or databases. The existing PostgreSQL service must be enabled.
The `port` and `package` service options can be overridden.

The companion `nixos-server` configuration adds the module and HTTPS proxy at
`https://habits.steenblik.ch`. Its input uses this repository's remote SSH URL,
with a pinned revision on `feature/habit-tracker-api`. Give the server's GitOps
deploy key read access to this repository, as with `server-dashboard`.
For future updates, publish the new API revision, update its `rev` in the server's
`flake.nix`, run `nix flake update habit-tracker-api`, and commit both flake files
before deployment.

### 1. Create the PostgreSQL role and database on the server

Run these once, before deploying the enabled API service:

```sh
sudo -u postgres createuser --no-superuser --no-createdb --no-createrole htapi
sudo -u postgres createdb --owner=htapi htapi
```

No database password is needed. PostgreSQL must allow `local htapi htapi peer`;
NixOS's normal `local all all peer` rule also covers this. If the database already
exists, inspect its owner rather than rerunning the creation commands.

### 2. Deploy the server configuration

From `~/projects/nixos-server`, use the repository's documented deployment command:

```sh
nix run nixpkgs#nixos-rebuild -- switch --flake .#nixos-server --target-host nixos-server --build-host nixos-server --use-substitutes --sudo --ask-sudo-password
```

On the server, check:

```sh
sudo systemctl status habit-tracker-api
sudo journalctl -u habit-tracker-api -n 50
sudo -u htapi psql -h /run/postgresql -d htapi -c '\conninfo'
curl --fail https://habits.steenblik.ch/health
```

The existing proxy setup requests the certificate and adds the hostname to dynamic DNS.
On startup Evolve applies `Migrations/V*.sql` and records its migration history.
Schema changes belong in new migrations; do not edit a migration after deployment.
Evolve erase is disabled. A failed migration prevents API startup.

### 3. Obtain the API token

The service creates a random token on its first start and preserves it across restarts:

```sh
sudo cat /var/lib/habit-tracker-api/api-token
```

Keep this value for Scriptable setup. API requests require `Authorization: Bearer <token>`.
`/health` and `/widget.js` are public and contain no private habit data.
The token lives outside the Nix store and repository. Back it up separately from the database.

### 4. Create your three habits through the API

Run on the server. These are example colors and a reading target of 20 pages; change
the JSON before sending if you prefer different settings. `target` controls full brightness.

```sh
htapi_token=$(sudo cat /var/lib/habit-tracker-api/api-token)

curl --fail-with-body --silent --show-error https://habits.steenblik.ch/api/habits \
  -H "Authorization: Bearer $htapi_token" -H 'Content-Type: application/json' \
  --data '{"id":"workout","name":"Work out","color":"#49d17d","target":1,"binary":true}'

curl --fail-with-body --silent --show-error https://habits.steenblik.ch/api/habits \
  -H "Authorization: Bearer $htapi_token" -H 'Content-Type: application/json' \
  --data '{"id":"stretch","name":"Stretch","color":"#b18aff","target":1,"binary":true}'

curl --fail-with-body --silent --show-error https://habits.steenblik.ch/api/habits \
  -H "Authorization: Bearer $htapi_token" -H 'Content-Type: application/json' \
  --data '{"id":"read","name":"Read","color":"#4bb8f5","target":20,"binary":false}'

unset htapi_token
```

## iPhone: Scriptable setup

1. In Safari on the iPhone, open `https://habits.steenblik.ch/widget.js` and copy the
   entire script. Alternatively transfer `scriptable/Habit Tracker.js` to the phone.
2. Open Scriptable, tap **+**, and paste the script. Name it **Habit Tracker**.
3. Run it using the play button. Enter `https://habits.steenblik.ch` and the token
   obtained above. Both values are saved in Scriptable's iPhone Keychain, not the script.
4. Choose a habit to preview. Running the script manually again lets you change
   the API address or token.
5. Return to the Home Screen, press and hold an empty area, then choose
   **Edit → Add Widget → Scriptable**. Add a **medium** widget.
6. Press and hold the widget and choose **Edit Widget**. Set **Script** to
   **Habit Tracker**, **When Interacting** to **Run Script**, and **Parameter** to
   `workout` (the API habit ID).
7. Repeat for two more medium widgets, using `stretch` and `read` as their parameters.
8. For workout and stretching, use **Complete today** to update in place if your
   Scriptable version supports interactive toggles. Tapping the heatmap opens a
   Scriptable confirmation instead; this also works on versions without toggles.
9. Tap the reading heatmap to open Scriptable's number-entry popup. Enter the
   **total pages read today**, then save. Entering 20 twice still means 20 pages.

For a Lock Screen widget, hold the Lock Screen, choose **Customize → Lock Screen**,
tap the widget area, and add Scriptable's rectangular widget. Tap its configuration
to select **Habit Tracker** and a habit ID. iOS controls the widget's tint and
background; it cannot preserve the Home Screen's full colors and black background.
The year grid is very small at this size. Tapping opens the same editing flow and
may require unlocking the phone.

Widgets request a refresh every 30 minutes; iOS decides when to actually run them.
Interactive controls request a redraw after saving. Edits made in Scriptable may
take until the next widget refresh to appear on the Home Screen. Cached history
can be shown offline, with an **Offline · saved data** label; updates require connectivity.
Input popups run inside Scriptable, not inside the widget itself.

## API

All `/api` endpoints require the bearer token. JSON uses camelCase.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/habits` | List habit configurations |
| POST | `/api/habits` | Create a habit; duplicate IDs return 409 |
| PUT | `/api/habits/{id}` | Replace settings, including name, color, and target |
| GET | `/api/habits/{id}/history` | Configuration and latest 372 daily values |
| PUT | `/api/habits/{id}/days/{yyyy-MM-dd}` | Save `{"value":23}` for a calendar day |

Habit settings use the same body as the creation examples. IDs are immutable.
Binary habits use `target:1` and daily values of 0 or 1. Count habits accept
nonnegative integers. A count habit with saved values above one cannot be changed
to binary until those values are corrected through the daily-value API.
Future dates are rejected; older dates remain editable. Repeated daily writes
replace the value rather than adding to it.

History includes `habit`, `today`, `start`, and `days:[{"date":"2026-12-01","value":null}]`.
The latest 372 days are shown Monday-first in a 54-column, seven-row grid; unused
cells are blank. Dates are calculated on the server in `Europe/Zurich`, regardless
of the phone's timezone. Missing days have `null` values and appear dark gray, as
do zero-value days; no past history is invented. Values are kept indefinitely in
PostgreSQL, including days outside the visible window. Daily totals remain unchanged
when the calendar rolls over; the next day starts with no entry.

Back up the `htapi` PostgreSQL database using the server's database backup policy.
The existing server configuration already places PostgreSQL on the snapshotted ZFS
dataset; snapshots are separate from an off-server backup.
