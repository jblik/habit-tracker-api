self:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.services.habit-tracker-api;
in
{
  options.services.habit-tracker-api = {
    enable = lib.mkEnableOption "the habit tracker API";
    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      description = "Habit tracker API package.";
    };
    port = lib.mkOption {
      type = lib.types.port;
      default = 5182;
      description = "Loopback HTTP port; expose through an HTTPS reverse proxy.";
    };
  };

  config = lib.mkIf cfg.enable {
    users.groups.htapi = { };
    users.users.htapi = {
      isSystemUser = true;
      group = "htapi";
    };

    systemd.services.habit-tracker-api = {
      description = "Habit tracker API";
      wantedBy = [ "multi-user.target" ];
      requires = [ "postgresql.service" ];
      after = [
        "network.target"
        "postgresql.service"
      ];
      environment = {
        ASPNETCORE_URLS = "http://127.0.0.1:${toString cfg.port}";
        ConnectionStrings__HabitTracker = "Host=/run/postgresql;Database=htapi;Username=htapi";
        HABIT_TRACKER_TOKEN_FILE = "/var/lib/habit-tracker-api/api-token";
        DOTNET_EnableDiagnostics = "0";
      };
      preStart = ''
        if [ ! -s /var/lib/habit-tracker-api/api-token ]; then
          umask 077
          ${lib.getExe pkgs.openssl} rand -hex 32 > /var/lib/habit-tracker-api/api-token
        fi
      '';
      serviceConfig = {
        ExecStart = lib.getExe cfg.package;
        User = "htapi";
        Group = "htapi";
        StateDirectory = "habit-tracker-api";
        StateDirectoryMode = "0700";
        UMask = "0077";
        Restart = "on-failure";
        RestartSec = 5;
        NoNewPrivileges = true;
        PrivateTmp = true;
        PrivateDevices = true;
        ProtectHome = true;
        ProtectSystem = "strict";
        RestrictAddressFamilies = [
          "AF_UNIX"
          "AF_INET"
          "AF_INET6"
        ];
      };
    };
  };
}
