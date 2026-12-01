namespace HabitTracker

open System
open System.IO
open Npgsql

module Storage =
    let private readHabit (reader: System.Data.Common.DbDataReader) =
        { Id = reader.GetString 0
          Name = reader.GetString 1
          Color = reader.GetString 2
          Target = reader.GetInt32 3
          Type = reader.GetString 4
          Unit = reader.GetString 5
          Inverted = reader.GetBoolean 6 }

    let migrate connectionString =
        use connection = new NpgsqlConnection(connectionString)
        let migration = EvolveDb.Evolve(connection, Action<string>(Console.WriteLine))
        migration.Locations <- [| Path.Combine(AppContext.BaseDirectory, "Migrations") |]
        migration.IsEraseDisabled <- true
        migration.Migrate()

    let habits (source: NpgsqlDataSource) = task {
        use command = source.CreateCommand("SELECT id, name, color, target, type, unit, inverted FROM habits ORDER BY id")
        use! reader = command.ExecuteReaderAsync()
        let rows = ResizeArray<Habit>()
        let mutable more = true
        while more do
            let! next = reader.ReadAsync()
            more <- next
            if next then rows.Add(readHabit reader)
        return rows.ToArray()
    }

    let find (source: NpgsqlDataSource) id = task {
        use command = source.CreateCommand("SELECT id, name, color, target, type, unit, inverted FROM habits WHERE id = $1")
        command.Parameters.AddWithValue(id) |> ignore
        use! reader = command.ExecuteReaderAsync()
        let! found = reader.ReadAsync()
        return if found then Some(readHabit reader) else None
    }

    let private parameters (command: NpgsqlCommand) habit =
        command.Parameters.AddWithValue(habit.Id) |> ignore
        command.Parameters.AddWithValue(habit.Name) |> ignore
        command.Parameters.AddWithValue(habit.Color) |> ignore
        command.Parameters.AddWithValue(habit.Target) |> ignore
        command.Parameters.AddWithValue(habit.Type) |> ignore
        command.Parameters.AddWithValue(habit.Unit) |> ignore
        command.Parameters.AddWithValue(habit.Inverted) |> ignore

    let create (source: NpgsqlDataSource) habit = task {
        use command = source.CreateCommand("INSERT INTO habits (id, name, color, target, type, unit, inverted) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING")
        parameters command habit
        let! affected = command.ExecuteNonQueryAsync()
        return affected = 1
    }

    let update (source: NpgsqlDataSource) habit = task {
        use command = source.CreateCommand("""
            UPDATE habits SET name = $2, color = $3, target = $4, type = $5, unit = $6, inverted = $7
            WHERE id = $1
            """)
        parameters command habit
        let! affected = command.ExecuteNonQueryAsync()
        return affected = 1
    }

    let history (source: NpgsqlDataSource) habit (today: DateOnly) = task {
        let start = today.AddDays(-371)
        use command = source.CreateCommand("SELECT day, value FROM daily_values WHERE habit = $1 AND day BETWEEN $2 AND $3 ORDER BY day")
        command.Parameters.AddWithValue(habit.Id) |> ignore
        command.Parameters.AddWithValue(start) |> ignore
        command.Parameters.AddWithValue(today) |> ignore
        use! reader = command.ExecuteReaderAsync()
        let values = Collections.Generic.Dictionary<DateOnly, int>()
        let mutable more = true
        while more do
            let! next = reader.ReadAsync()
            more <- next
            if next then values.Add(reader.GetFieldValue<DateOnly>(0), reader.GetInt32(1))

        return
            { Habit = habit
              Today = Domain.format today
              Start = Domain.format start
              Days =
                Array.init 372 (fun offset ->
                    let date = start.AddDays offset
                    { Date = Domain.format date
                      Value = match values.TryGetValue date with true, value -> Nullable value | _ -> Nullable() }) }
    }

    let value (source: NpgsqlDataSource) habit (date: DateOnly) = task {
        use command = source.CreateCommand("SELECT value FROM daily_values WHERE habit = $1 AND day = $2")
        command.Parameters.AddWithValue(habit.Id) |> ignore
        command.Parameters.AddWithValue(date) |> ignore
        let! result = command.ExecuteScalarAsync()
        return match result with :? int as value -> Nullable value | _ -> Nullable()
    }

    let save (source: NpgsqlDataSource) habit (date: DateOnly) value = task {
        use command = source.CreateCommand("""
            INSERT INTO daily_values (habit, day, value) VALUES ($1, $2, $3)
            ON CONFLICT (habit, day) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
            """)
        command.Parameters.AddWithValue(habit.Id) |> ignore
        command.Parameters.AddWithValue(date) |> ignore
        command.Parameters.AddWithValue(value) |> ignore
        let! _ = command.ExecuteNonQueryAsync()
        return ()
    }
