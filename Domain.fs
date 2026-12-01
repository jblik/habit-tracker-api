namespace HabitTracker

open System

[<CLIMutable>]
type Habit =
    { Id: string
      Name: string
      Color: string
      Target: int
      Type: string
      Unit: string
      Inverted: bool }

type Day = { Date: string; Value: Nullable<int> }

type History =
    { Habit: Habit
      Today: string
      Start: string
      Days: Day array }

[<CLIMutable>]
type Update = { Value: Nullable<int> }

module Domain =
    let zone = TimeZoneInfo.FindSystemTimeZoneById "Europe/Zurich"

    let today () =
        TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, zone).DateTime |> DateOnly.FromDateTime

    let format (date: DateOnly) = date.ToString "yyyy-MM-dd"

    let validValue habit value = value >= 0 && (habit.Type <> "boolean" || value <= 1)

    let validHabit habit =
        not (isNull habit.Id)
        && Text.RegularExpressions.Regex.IsMatch(habit.Id, "^[a-z][a-z0-9-]{0,63}$")
        && not (String.IsNullOrWhiteSpace habit.Name)
        && not (isNull habit.Color)
        && Text.RegularExpressions.Regex.IsMatch(habit.Color, "^#[0-9a-fA-F]{6}$")
        && List.contains habit.Type [ "boolean"; "count" ]
        && not (isNull habit.Unit)
        && habit.Target > 0
        && (habit.Type <> "boolean" || habit.Target = 1)
