namespace HabitTracker

open System
open System.Globalization
open System.Net
open System.Threading.Tasks
open Microsoft.AspNetCore.Antiforgery
open Microsoft.AspNetCore.Builder
open Microsoft.AspNetCore.Http
open Microsoft.Extensions.DependencyInjection

module Frontend =
    let private encode (value: string) = WebUtility.HtmlEncode value

    let private document body =
        """<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Habit Tracker</title><style>
:root{color-scheme:dark;font-family:system-ui,sans-serif;background:#090909;color:#eee}*{box-sizing:border-box}body{max-width:760px;margin:0 auto;padding:32px 20px}header{display:flex;align-items:center;justify-content:space-between;gap:16px}h1{font-size:1.8rem}h2{margin-top:0;font-size:1.25rem}p{line-height:1.5;color:#aaa}section{border:1px solid #333;border-radius:14px;padding:24px;margin:24px 0;background:#121212}label{display:block;font-size:.95rem;margin:16px 0 6px}input,select,button{font:inherit;border-radius:7px;border:1px solid #444;padding:10px;background:#1b1b1b;color:#fff;width:100%}input[type=color]{height:46px;padding:4px}button{cursor:pointer;background:#244932;border-color:#39734e;margin-top:20px;width:auto;padding:10px 18px}header button{margin:0;background:#222;border-color:#444}.row{display:grid;grid-template-columns:1fr 1fr;gap:16px}.hint{font-size:.9rem}.error{color:#ffb4b4;background:#381c1c;padding:12px;border-radius:8px}code{color:#ccc}a{color:#98d9af}@media(max-width:480px){.row{grid-template-columns:1fr;gap:0}body{padding:16px}section{padding:18px}}
</style><body>""" + body + "</body></html>"

    let private csrf (context: HttpContext) =
        let tokens = context.RequestServices.GetRequiredService<IAntiforgery>().GetAndStoreTokens context
        "<input type=\"hidden\" name=\"" + encode tokens.FormFieldName + "\" value=\"" + encode tokens.RequestToken + "\">"

    let private input name label kind value extra =
        "<label>" + label + "<input name=\"" + name + "\" type=\"" + kind + "\" value=\"" + encode value + "\" " + extra + "></label>"

    let private select name label value options =
        "<label>" + label + "<select name=\"" + name + "\">"
        + (options |> List.map (fun (key, title) -> "<option value=\"" + key + "\"" + (if key = value then " selected" else "") + ">" + title + "</option>") |> String.concat "")
        + "</select></label>"

    let private fields habit editing =
        input "name" "Name" "text" habit.Name "required maxlength=200"
        + input "id" "Widget ID" "text" habit.Id (if editing then "readonly" else "placeholder=\"Generated from name if blank\" pattern=\"[a-z][a-z0-9-]{0,63}\" maxlength=64")
        + "<div class=row>"
        + input "color" "Color" "color" habit.Color "required"
        + select "type" "Type" habit.Type [ "boolean", "Boolean (yes / no)"; "count", "Number (arbitrary units)" ]
        + "</div><div class=row>"
        + input "target" "Target / full scale" "number" (string habit.Target) "required min=1 max=2147483647 step=1"
        + input "unit" "Unit" "text" habit.Unit "placeholder=\"pages, minutes, repetitions…\" maxlength=80"
        + "</div>"
        + select "inverted" "Good or bad habit?" (if habit.Inverted then "true" else "false") [ "false", "Good: more means more color"; "true", "Bad: more means less color" ]
        + "<p class=hint>Type selects the input control. Target sets the full scale. Values can exceed the target; only color intensity is capped. Bad habits fade to gray at that value. Missing days stay gray.</p>"

    let private login context error =
        document (
            "<h1>Habit Tracker</h1><p>Manage your habits on the VPN.</p>"
            + (if String.IsNullOrEmpty error then "" else "<p class=error>" + encode error + "</p>")
            + "<section><h2>Sign in</h2><form method=post action=/manage/login>" + csrf context
            + input "token" "API token" "password" "" "required autocomplete=current-password"
            + "<button>Sign in</button></form></section>")

    let private page context entries date error draft =
        let token = csrf context
        let habitForm habit editing =
            "<section><h2>" + (if editing then encode habit.Name else "Add a habit") + "</h2><form method=post action=\""
            + (if editing then "/manage/habits/" + habit.Id else "/manage/habits") + "\">" + token + fields habit editing
            + "<button>" + (if editing then "Save changes" else "Create habit") + "</button></form></section>"
        let dailyForm (habit, value: Nullable<int>) =
            "<section><h2>" + encode habit.Name + " · " + Domain.format date + "</h2><form method=post action=\"/manage/habits/" + habit.Id + "/value\">" + token
            + (if habit.Type = "boolean" then
                select "value" "Value" (if not value.HasValue then "" elif value.Value > 0 then "1" else "0") [ "", "Not recorded"; "0", "No"; "1", "Yes" ]
               else
                input "value" ("Daily total" + (if habit.Unit = "" then "" else " (" + encode habit.Unit + ")")) "number" (if value.HasValue then string value.Value else "") "required min=0 max=2147483647 step=1")
            + "<input type=hidden name=date value=\"" + Domain.format date + "\"><button>Save value</button></form></section>"
        document (
            "<header><h1>Habit Tracker</h1><form method=post action=/manage/logout>" + token + "<button>Sign out</button></form></header>"
            + "<p>Create a habit, then use its widget ID as the parameter in Scriptable. Changes apply to its existing history and widgets.</p>"
            + (if String.IsNullOrEmpty error then "" else "<p class=error role=alert>" + encode error + "</p>")
            + habitForm draft false
            + "<section><h2>Edit daily values</h2><form method=get action=/>"
            + input "date" "Entry date" "date" (Domain.format date) ("required max=\"" + Domain.format (Domain.today()) + "\"")
            + "<button>Load values</button></form><p class=hint>Choose a date and load its saved values, then save a correction below. You can edit dates older than the heatmap.</p></section>"
            + (entries |> Array.map (fun ((habit, _) as entry) -> dailyForm entry + habitForm habit true) |> String.concat ""))

    let map (app: WebApplication) source (authorized: string -> bool) =
        let signedIn (context: HttpContext) = authorized context.Request.Cookies["htapi"]
        let empty = { Id = ""; Name = ""; Color = "#49d17d"; Target = 1; Type = "boolean"; Unit = ""; Inverted = false }
        let html content = Results.Content(content, "text/html; charset=utf-8")
        let show (context: HttpContext) error draft = task {
            let! habits = Storage.habits source
            let today = Domain.today()
            let requested = context.Request.Query["date"].ToString()
            let date, error =
                match DateOnly.TryParseExact(requested, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None) with
                | true, parsed when parsed <= today -> parsed, error
                | _ when requested = "" -> today, error
                | _ -> today, "Choose a valid date no later than today."
            let! entries =
                habits
                |> Array.map (fun habit -> task {
                    let! value = Storage.value source habit date
                    return habit, value
                })
                |> Task.WhenAll
            return html (page context entries date error draft)
        }
        let post path requireLogin handler =
            app.MapPost(path, Func<HttpContext, Task<IResult>>(fun context -> task {
                context.Response.Headers.CacheControl <- "no-store"
                if requireLogin && not (signedIn context) then
                    return Results.Redirect "/"
                else
                    try
                        do! context.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync context
                        return! handler context
                    with :? AntiforgeryValidationException ->
                        return Results.BadRequest "The form expired. Reload the page and try again."
            })) |> ignore

        app.MapGet("/", Func<HttpContext, Task<IResult>>(fun context -> task {
            context.Response.Headers.CacheControl <- "no-store"
            if signedIn context then return! show context "" empty
            else return html (login context "")
        })) |> ignore

        post "/manage/login" false (fun context -> task {
            let! form = context.Request.ReadFormAsync()
            let token = form["token"].ToString().Trim()
            if authorized token then
                context.Response.Cookies.Append("htapi", token, CookieOptions(HttpOnly = true, Secure = true, SameSite = SameSiteMode.Strict, Path = "/"))
                return Results.Redirect "/"
            else
                context.Response.StatusCode <- 401
                return html (login context "The API token is incorrect.")
        })
        post "/manage/logout" true (fun context -> task {
            context.Response.Cookies.Delete "htapi"
            return Results.Redirect "/"
        })

        let save editing (context: HttpContext) = task {
            let! form = context.Request.ReadFormAsync()
            let value name = form[name].ToString().Trim()
            let id =
                if editing then context.Request.RouteValues["id"].ToString()
                elif value "id" <> "" then value "id"
                else Text.RegularExpressions.Regex.Replace((value "name").ToLowerInvariant(), "[^a-z0-9]+", "-").Trim('-')
            let target = match Int32.TryParse(value "target") with true, n -> n | _ -> 0
            let habit = { Id = id; Name = value "name"; Color = value "color"; Target = target; Type = value "type"; Unit = value "unit"; Inverted = value "inverted" = "true" }
            if not (Domain.validHabit habit) then
                return! show context "Check the settings: use a valid widget ID and a positive target." (if editing then empty else habit)
            elif editing then
                let! updated = Storage.update source habit
                return if updated then Results.Redirect "/" else Results.NotFound()
            else
                let! created = Storage.create source habit
                if created then return Results.Redirect "/"
                else return! show context "That widget ID already exists. Choose another ID." habit
        }
        post "/manage/habits" true (save false)
        post "/manage/habits/{id}" true (save true)
        post "/manage/habits/{id}/value" true (fun context -> task {
            let! form = context.Request.ReadFormAsync()
            let! found = Storage.find source (context.Request.RouteValues["id"].ToString())
            match found with
            | None -> return Results.NotFound()
            | Some habit ->
                match DateOnly.TryParseExact(form["date"].ToString(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None), Int32.TryParse(form["value"].ToString()) with
                | (true, date), (true, value) when date <= Domain.today() && Domain.validValue value ->
                    do! Storage.save source habit date value
                    return Results.Redirect ("/?date=" + Domain.format date)
                | _ -> return! show context "Choose a date no later than today and enter a nonnegative whole number." empty
        })
