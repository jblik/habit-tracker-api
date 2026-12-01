open System
open System.Globalization
open System.IO
open System.Security.Cryptography
open System.Text
open System.Threading.Tasks
open HabitTracker
open Microsoft.AspNetCore.Antiforgery
open Microsoft.AspNetCore.Builder
open Microsoft.AspNetCore.Http
open Microsoft.AspNetCore.HttpOverrides
open Microsoft.Extensions.Configuration
open Microsoft.Extensions.DependencyInjection

let builder = WebApplication.CreateBuilder()

let tokenPath = Environment.GetEnvironmentVariable "HABIT_TRACKER_TOKEN_FILE"
if String.IsNullOrWhiteSpace tokenPath then failwith "HABIT_TRACKER_TOKEN_FILE is required."
let token = File.ReadAllText(tokenPath).Trim()
if token.Length < 32 then failwith "The API token must contain at least 32 characters."
let tokenHash = SHA256.HashData(Encoding.UTF8.GetBytes token)
let authorized (value: string) =
    not (String.IsNullOrEmpty value)
    && CryptographicOperations.FixedTimeEquals(tokenHash, SHA256.HashData(Encoding.UTF8.GetBytes value))

let connectionString = builder.Configuration.GetConnectionString "HabitTracker"
if String.IsNullOrWhiteSpace connectionString then failwith "ConnectionStrings__HabitTracker is required."
Storage.migrate connectionString
builder.Services.AddSingleton<Npgsql.NpgsqlDataSource>(Npgsql.NpgsqlDataSource.Create connectionString) |> ignore
builder.Services.AddAntiforgery(fun options ->
    options.Cookie.SecurePolicy <- CookieSecurePolicy.Always
    options.Cookie.SameSite <- SameSiteMode.Strict) |> ignore
let app = builder.Build()
app.UseForwardedHeaders(ForwardedHeadersOptions(ForwardedHeaders = ForwardedHeaders.XForwardedProto)) |> ignore
let source = app.Services.GetRequiredService<Npgsql.NpgsqlDataSource>()

app.Use(Func<HttpContext, RequestDelegate, Task>(fun context next -> task {
    if context.Request.Path.StartsWithSegments(PathString "/api") then
        context.Response.Headers.CacheControl <- "no-store"
        let header = context.Request.Headers.Authorization.ToString()
        let validToken =
            header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
            && authorized (header.Substring 7)
        if validToken then
            do! next.Invoke context
        else
            context.Response.StatusCode <- 401
            context.Response.Headers.WWWAuthenticate <- "Bearer"
    else
        do! next.Invoke context
})) |> ignore

app.MapGet("/health", Func<IResult>(fun () -> Results.Ok {| status = "ok" |})) |> ignore
app.MapGet("/widget.js", Func<IResult>(fun () ->
    Results.File(Path.Combine(AppContext.BaseDirectory, "scriptable", "Habit Tracker.js"), "text/plain; charset=utf-8"))) |> ignore
app.MapGet("/api/habits", Func<Task<IResult>>(fun () -> task {
    let! habits = Storage.habits source
    return Results.Ok habits
})) |> ignore

app.MapPost("/api/habits", Func<Habit, Task<IResult>>(fun habit -> task {
    if not (Domain.validHabit habit) then
        return Results.BadRequest {| error = "Supply an id (lowercase letters, digits, hyphens), name, #RRGGBB color, positive target, type (boolean or count), unit, and inverted flag. Boolean habits require target 1." |}
    else
        let! created = Storage.create source habit
        return if created then Results.Created($"/api/habits/{habit.Id}/history", habit) else Results.Conflict {| error = "Habit ID already exists." |}
})) |> ignore

app.MapPut("/api/habits/{id}", Func<string, Habit, Task<IResult>>(fun id habit -> task {
    if id <> habit.Id || not (Domain.validHabit habit) then
        return Results.BadRequest {| error = "Supply valid habit settings with an id matching the URL." |}
    else
        let! existing = Storage.find source id
        match existing with
        | None -> return Results.NotFound()
        | Some _ ->
            let! updated = Storage.update source habit
            return if updated then Results.Ok habit else Results.Conflict {| error = "Existing daily values greater than one prevent changing this habit to boolean." |}
})) |> ignore

app.MapGet("/api/habits/{id}/history", Func<string, Task<IResult>>(fun id -> task {
    let! found = Storage.find source id
    match found with
    | None -> return Results.NotFound()
    | Some habit ->
        let! history = Storage.history source habit (Domain.today())
        return Results.Ok history
})) |> ignore

app.MapPut("/api/habits/{id}/days/{date}", Func<string, string, Update, Task<IResult>>(fun id date update -> task {
    let! found = Storage.find source id
    match found with
    | None -> return Results.NotFound()
    | Some habit ->
        match DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None) with
        | true, parsed when parsed <= Domain.today() && update.Value.HasValue && Domain.validValue habit update.Value.Value ->
            do! Storage.save source habit parsed update.Value.Value
            return Results.NoContent()
        | _ -> return Results.BadRequest {| error = "Use a non-future yyyy-MM-dd date and a nonnegative integer value (0 or 1 for boolean habits)." |}
})) |> ignore

Frontend.map app source authorized

app.Run()
