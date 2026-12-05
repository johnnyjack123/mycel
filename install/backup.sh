#!/usr/bin/env bash
# Installs a Mycel backup server: downloads its compose file, asks for its settings one by one and writes them to a
# .env next to it, then starts it if you like and makes the first invitation. Run it where the backup server should
# live:
#
#   curl -fsSL https://raw.githubusercontent.com/johnnyjack123/mycel/main/install/backup.sh -o install-backup.sh
#   bash install-backup.sh
#
# Doing the same by hand is described in docs/BACKUP.md.
set -euo pipefail

REPO_RAW="https://raw.githubusercontent.com/johnnyjack123/mycel/${MYCEL_REF:-main}"
COMPOSE_FILE="docker-compose.backup.yml"
# The settings file compose reads; another name only for trying the installer out.
ENV_FILE="${MYCEL_ENV_FILE:-.env}"

# --- asking -----------------------------------------------------------------------------------------------------
# Read from the terminal even when the script itself came through a pipe.
if [ -t 0 ]; then INPUT=/dev/stdin
elif [ "${MYCEL_INSTALL_INPUT:-}" != "stdin" ] && { : </dev/tty; } 2>/dev/null; then INPUT=/dev/tty
else INPUT=/dev/stdin
fi

bold=$(printf '\033[1m'); dim=$(printf '\033[2m'); reset=$(printf '\033[0m')
[ -t 1 ] || { bold=""; dim=""; reset=""; }

say() { printf '%s\n' "$*"; }
explain() { printf '%s%s%s\n' "$dim" "$*" "$reset"; }
heading() { printf '\n%s== %s ==%s\n' "$bold" "$*" "$reset"; }

# ask VAR "Question" "default" - Enter takes the default.
ask() {
  # A name of its own: a caller's variable of the same name would be shadowed and never set.
  local __reply
  if [ -n "$3" ]; then printf '%s [%s]: ' "$2" "$3"; else printf '%s: ' "$2"; fi
  IFS= read -r __reply <"$INPUT" || __reply=""
  __reply="${__reply:-$3}"
  # Single quotes would end the value in .env; nothing here needs them.
  __reply="${__reply//\'/}"
  printf -v "$1" '%s' "$__reply"
}

# confirm "Question" "y|n" - true for yes.
confirm() {
  local choice
  ask choice "$1 (y/n)" "$2"
  case "$choice" in [yYjJ]*) return 0 ;; *) return 1 ;; esac
}

fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }

download() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL "$1" -o "$2"
  elif command -v wget >/dev/null 2>&1; then wget -qO "$2" "$1"
  else fail "neither curl nor wget is installed"
  fi
}

compose() {
  if docker compose version >/dev/null 2>&1; then docker compose -f "$COMPOSE_FILE" "$@"
  elif command -v docker-compose >/dev/null 2>&1; then docker-compose -f "$COMPOSE_FILE" "$@"
  else return 127
  fi
}

# --- start ------------------------------------------------------------------------------------------------------
say "${bold}Mycel backup server - installer${reset}"
explain "Every question shows its default in brackets: press Enter to take it."
explain "A backup server makes backups easier; it does not replace backups made by hand."

have_docker=true
if ! command -v docker >/dev/null 2>&1 || ! compose version >/dev/null 2>&1; then
  have_docker=false
  say ""
  say "Docker with its compose plugin was not found. The installer can still write the files; install Docker"
  say "(https://docs.docker.com/engine/install/) and start the backup server afterwards with:"
  say "  docker compose -f $COMPOSE_FILE up -d"
  confirm "Go on without Docker for now?" "y" || exit 1
fi

heading "Where"
explain "The folder the backup server lives in: its compose file and its settings (.env), and by default its three"
explain "data folders. It can share the sync server's folder: both read the same .env, and their names do not clash."
ask target "Install into" "$PWD"
mkdir -p "$target" || fail "cannot create $target"
cd "$target"
target=$(pwd)

# Fresh, a backup server's own settings, or the sync server's settings to add to.
keep_env=false
append=false
if [ -f "$ENV_FILE" ] && grep -q '^MYCEL_SERVER=' "$ENV_FILE"; then
  say ""
  say "This folder has a backup server's settings already."
  if grep -q '^MYCEL_JWT_SECRET=' "$ENV_FILE"; then
    # Written anew, the sync server's settings in the same file would go with it.
    say "They share the .env with the sync server's, so they are kept; change them there by hand."
    keep_env=true
  elif confirm "Keep them and only download the compose file?" "y"; then
    keep_env=true
  fi
elif [ -f "$ENV_FILE" ]; then
  say ""
  say "This folder has the sync server's settings (.env). The backup server can live beside it: its settings are"
  say "added to the same file, nothing in it changes."
  confirm "Add the backup server here?" "y" || exit 1
  append=true
fi

heading "Download"
download "$REPO_RAW/$COMPOSE_FILE" "$COMPOSE_FILE.new" || fail "could not download $REPO_RAW/$COMPOSE_FILE"
mv "$COMPOSE_FILE.new" "$COMPOSE_FILE"
say "Downloaded $COMPOSE_FILE into $target."

if [ "$keep_env" = false ]; then
  heading "Sync server"
  explain "The sync server's address, as your devices are given it (wss://sync.example.com). The backup server only"
  explain "connects outward, to this address - it needs no port of its own. On the same machine as the sync server,"
  explain "the public address often does not work from inside a container: give the one it reaches directly, such as"
  explain "ws://192.168.1.10:1234 - ws://, not wss://, since the sync server speaks no TLS on its own port."
  while :; do
    ask server "Sync server" ""
    case "$server" in ws://?*|wss://?*) break ;; *) say "An address starting with ws:// or wss://, please." ;; esac
  done

  heading "Name"
  explain "What your devices show this backup server as."
  ask name "Name" "$(hostname 2>/dev/null || echo 'backup server')"

  heading "Folders"
  explain "Its own data: invitations, the keys of the vaults connected to it, their encrypted cache. Back it up;"
  explain "without it, every vault needs a new invitation."
  ask server_data "Data folder" "./backup-data"
  explain "The restic repositories of the vaults that keep their backups here, encrypted by restic: a NAS share or a"
  explain "mounted cloud folder is fine."
  ask encrypted "Folder for the encrypted backups" "./encrypted-vaults"
  explain "The decrypted copies, for vaults that keep one: every note in plain text. Only a disk you trust - and a"
  explain "cloud folder only if the cloud is your own."
  ask decrypted "Folder for the decrypted copies" "./decrypted-vaults"

  heading "Memory"
  explain "During a backup a vault's notes lie decrypted in memory, never on a disk. It has to hold every note and"
  explain "canvas of the largest vault (pictures and other files do not go there): 1g is plenty for most vaults."
  while :; do
    ask ram_disk "Memory for a backup (e.g. 512m, 1g, 2g)" "1g"
    case "$ram_disk" in *[0-9][mMgG]) break ;; *) say "A size such as 512m or 1g, please." ;; esac
  done

  heading "A NAS in your network"
  explain "Backups can also go to a cloud location (sftp, S3, rclone). One inside your own network - a NAS - is refused"
  explain "unless named here, so a backup task cannot reach into your network. Comma separated; empty for none."
  ask allow_hosts "Hosts in your network allowed as a backup location" ""

  # Beside the sync server, its user and group are the backup server's too: one PUID and PGID in the file.
  if [ "$append" = true ] && grep -q '^PUID=' "$ENV_FILE"; then
    owner_set=true
  else
    owner_set=false
    heading "File owner"
    explain "The user and group id the backup server runs as and that own its folders. 1000 is the first user on most"
    explain "systems; 'id' shows yours."
    ask puid "User id" "1000"
    ask pgid "Group id" "1000"
  fi

  if [ -f "$ENV_FILE" ]; then cp "$ENV_FILE" "$ENV_FILE.backup-$(date +%Y%m%d-%H%M%S)"; say "The old .env was kept as a copy beside it."; fi
  umask 077
  if [ "$append" = true ]; then exec 4>>"$ENV_FILE"; printf '\n' >&4; else exec 4>"$ENV_FILE"; fi
  {
    printf '# The backup server, written by the Mycel installer on %s. Explained in docs/backup.env and docs/BACKUP.md.\n\n' "$(date)"
    printf '# The sync server, as your devices are given it.\n'
    printf "MYCEL_SERVER='%s'\n\n" "$server"
    printf '# What your devices show this backup server as.\n'
    printf "MYCEL_BACKUP_NAME='%s'\n\n" "$name"
    printf '# Its own data: invitations, the keys of the connected vaults, their encrypted cache. Back it up.\n'
    printf "SERVER_DATA='%s'\n" "$server_data"
    printf '# The restic repositories kept here, encrypted.\n'
    printf "ENCRYPTED_VAULTS='%s'\n" "$encrypted"
    printf '# The decrypted copies - plain text: a disk you trust.\n'
    printf "DECRYPTED_VAULTS='%s'\n\n" "$decrypted"
    printf '# The memory a vault'"'"'s notes lie in, decrypted, during a backup.\n'
    printf "RAM_DISK='%s'\n\n" "$ram_disk"
    printf '# Hosts in this network a backup task may name as its location, comma separated.\n'
    printf "MYCEL_BACKUP_ALLOW_HOSTS='%s'\n" "$allow_hosts"
    if [ "$owner_set" = false ]; then
      printf '\n# The user and group it runs as; they own its folders.\n'
      printf "PUID='%s'\n" "$puid"
      printf "PGID='%s'\n" "$pgid"
    fi
  } >&4
  exec 4>&-
  umask 022
  say ""
  if [ "$append" = true ]; then say "Settings added to $target/$ENV_FILE."; else say "Settings written to $target/$ENV_FILE (readable only by you)."; fi
fi

heading "Start"
if [ "$have_docker" = true ] && confirm "Start the backup server now?" "y"; then
  compose pull
  compose up -d
  say ""
  say "The backup server runs."
  if confirm "Make an invitation now - for connecting one vault to it?" "y"; then
    ask person "Whose vault is it (a name, shown to you only)" "me"
    for attempt in 1 2 3 4 5 6 7 8 9 10; do
      if compose exec -T mycel-backup mycel-backup invite "$person"; then break; fi
      [ "$attempt" = 10 ] && say "It did not answer yet; make one later with: docker compose -f $COMPOSE_FILE exec mycel-backup mycel-backup invite <name>"
      sleep 3
    done
    say ""
    say "In Obsidian: Settings → Mycel → Backups → 'Connect a backup server' → Connect…, and paste the invitation."
  fi
else
  say "Start it later, in $target, with: docker compose -f $COMPOSE_FILE up -d"
fi

heading "Next"
say "  - Another invitation:  docker compose -f $COMPOSE_FILE exec mycel-backup mycel-backup invite <name>"
say "  - Its state:           docker compose -f $COMPOSE_FILE exec mycel-backup mycel-backup status"
say "  - Update it:           docker compose -f $COMPOSE_FILE pull && docker compose -f $COMPOSE_FILE up -d"
say "  - Everything else:     https://github.com/johnnyjack123/mycel/blob/main/docs/BACKUP.md"
