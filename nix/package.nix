{
  lib,
  buildDotnetModule,
  dotnetCorePackages,
}:
buildDotnetModule {
  pname = "habit-tracker-api";
  version = "0.1.0";

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../HabitTracker.Api.fsproj
      ../packages.lock.json
      ../global.json
      ../Domain.fs
      ../Storage.fs
      ../Program.fs
      ../Frontend.fs
      ../Migrations
      ../scriptable
    ];
  };

  projectFile = "HabitTracker.Api.fsproj";
  nugetDeps = ./deps.json;
  dotnet-sdk = dotnetCorePackages.sdk_11_0;
  dotnet-runtime = dotnetCorePackages.aspnetcore_11_0;
  executables = [ "HabitTracker.Api" ];
  meta.mainProgram = "HabitTracker.Api";
}
