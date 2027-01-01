#!/usr/bin/env bash
# Installs a Mycel backup server, or brings one up to date: downloads its compose file, asks for its settings one by
# one and writes them to a .env next to it, then starts it if you like and makes the first invitation. Run it where the
# backup server should live:
#
#   curl -fsSL https://raw.githubusercontent.com/johnnyjack123/mycel/1.2.0/install/backup.sh -o install-backup.sh
#   bash install-backup.sh
#
# Run again in the same folder, it keeps the .env there and asks only about the settings it lacks - those a newer
# version brought - and which version to run. Doing the same by hand is described in docs/BACKUP.md.
set -euo pipefail

# The release this installer belongs to: the README gives its address at that release's tag. Each release names its
# own (scripts/settings.mjs check).
RELEASE="1.2.0"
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

# The compose file of the version chosen: newest takes main's, as it takes the image built from main; a release, or
# a version pinned, this installer's release. MYCEL_REF names another (a branch, a tag) for trying one out. Taken from
# where Mycel is developed: main is only there what the newest image was built from.
compose_source() {
  local ref=${MYCEL_REF:-}
  if [ -z "$ref" ]; then
    if [ "$tag" = edge ]; then ref=main; else ref=$RELEASE; fi
  fi
  printf 'https://raw.githubusercontent.com/johnnyjack123/mycel-dev/%s/%s' "$ref" "$COMPOSE_FILE"
}

compose() {
  if docker compose version >/dev/null 2>&1; then docker compose -f "$COMPOSE_FILE" "$@"
  elif command -v docker-compose >/dev/null 2>&1; then docker-compose -f "$COMPOSE_FILE" "$@"
  else return 127
  fi
}

# --- the .env as it is ------------------------------------------------------------------------------------------
# has KEY - the .env sets KEY or names it in a comment: one made by hand from docs/backup.env leaves the optional
# settings commented out, and that is a choice already made.
has() { [ -f "$ENV_FILE" ] && grep -Eq "^[[:space:]]*(#[[:space:]]*)?$1=" "$ENV_FILE"; }

# current KEY - what the .env sets KEY to, without its quotes: the last line setting it, which is the one compose takes.
current() {
  [ -f "$ENV_FILE" ] || return 0
  sed -n "s/^[[:space:]]*$1=//p" "$ENV_FILE" | tail -n 1 | tr -d '\r' | sed "s/^'\(.*\)'\$/\1/; s/^\"\(.*\)\"\$/\1/"
}

# keep_copy - the .env as it was, kept beside it before the first change.
copied=false
keep_copy() {
  [ "$copied" = false ] || return 0
  cp "$ENV_FILE" "$ENV_FILE.backup-$(date +%Y%m%d-%H%M%S)"
  copied=true
  say "The .env as it was is kept as a copy beside it."
}

# replace KEY VALUE - the line setting KEY set to VALUE, added if there is none; every other line stays as it is.
replace() {
  local tmp="$ENV_FILE.new"
  # Through the environment, not -v: awk would read a backslash in the value as an escape.
  (umask 077; MYCEL_KEY="$1" MYCEL_LINE="$1='$2'" awk '
    $0 ~ "^[ \t]*" ENVIRON["MYCEL_KEY"] "=" { if (!done) print ENVIRON["MYCEL_LINE"]; done = 1; next }
    { print }
    END { if (!done) print ENVIRON["MYCEL_LINE"] }' "$ENV_FILE" >"$tmp")
  # Written over rather than moved, so the file keeps its owner and mode.
  cat "$tmp" >"$ENV_FILE"
  rm -f "$tmp"
}

# --- the settings -----------------------------------------------------------------------------------------------
# Each is asked by ask_<name> and written by write_<name>, in this order; the key after the colon tells whether a .env
# has it. A new setting goes here, into docker-compose.backup.yml and into docs/backup.env, whose keys a release's
# notes list when they are new (scripts/settings.mjs).
SETTINGS="tag:MYCEL_BACKUP_TAG server:MYCEL_SERVER name:MYCEL_BACKUP_NAME data:SERVER_DATA
  encrypted:ENCRYPTED_VAULTS decrypted:DECRYPTED_VAULTS ram:RAM_DISK allow:MYCEL_BACKUP_ALLOW_HOSTS owner:PUID"

version_word() { case "$1" in '' | latest) printf 'stable' ;; edge) printf 'newest' ;; *) printf '%s' "$1" ;; esac; }

ask_tag() {
  heading "Version"
  explain "stable: the newest release. For backups you rely on."
  explain "newest: every change as it is made, neither released nor audited yet - to try what comes next, beside a"
  explain "        sync server that runs the newest as well."
  explain "A release's version (1.1, 1.1.0) keeps the backup server at it."
  local choice
  while :; do
    ask choice "Version (stable/newest)" "$(version_word "$tag")"
    case "$choice" in
      stable | latest) tag=latest; break ;;
      newest | edge) tag=edge; break ;;
      *[!0-9.]* | .* | *. | *..*) say "stable, newest or a version such as 1.1, please." ;;
      *.*) tag="$choice"; break ;;
      *) say "stable, newest or a version such as 1.1, please." ;;
    esac
  done
}
write_tag() {
  printf '# The version run: latest (the newest release), edge (every change as it is made) or a release, such as 1.1.\n'
  printf "MYCEL_BACKUP_TAG='%s'\n\n" "$tag"
}

ask_server() {
  heading "Sync server"
  explain "The sync server's address, as your devices are given it (wss://sync.example.com). The backup server only"
  explain "connects outward, to this address - it needs no port of its own. On the same machine as the sync server,"
  explain "the public address often does not work from inside a container: give the one it reaches directly, such as"
  explain "ws://192.168.1.10:1234 - ws://, not wss://, since the sync server speaks no TLS on its own port."
  while :; do
    ask server "Sync server" ""
    case "$server" in ws://?* | wss://?*) break ;; *) say "An address starting with ws:// or wss://, please." ;; esac
  done
}
write_server() {
  printf '# The sync server, as your devices are given it.\n'
  printf "MYCEL_SERVER='%s'\n\n" "$server"
}

ask_name() {
  heading "Name"
  explain "What your devices show this backup server as."
  ask backup_name "Name" "$(hostname 2>/dev/null || echo 'backup server')"
}
write_name() {
  printf '# What your devices show this backup server as.\n'
  printf "MYCEL_BACKUP_NAME='%s'\n\n" "$backup_name"
}

ask_data() {
  heading "Its own data"
  explain "Invitations, the keys of the vaults connected to it, their encrypted cache. Back it up; without it, every"
  explain "vault needs a new invitation."
  ask server_data "Data folder" "./backup-data"
}
write_data() {
  printf '# Its own data: invitations, the keys of the connected vaults, their encrypted cache. Back it up.\n'
  printf "SERVER_DATA='%s'\n\n" "$server_data"
}

ask_encrypted() {
  heading "Encrypted backups"
  explain "The restic repositories of the vaults that keep their backups here, encrypted by restic: a NAS share or a"
  explain "mounted cloud folder is fine."
  ask encrypted "Folder for the encrypted backups" "./encrypted-vaults"
}
write_encrypted() {
  printf '# The restic repositories kept here, encrypted.\n'
  printf "ENCRYPTED_VAULTS='%s'\n\n" "$encrypted"
}

ask_decrypted() {
  heading "Decrypted copies"
  explain "The decrypted copies, for vaults that keep one: every note in plain text. Only a disk you trust - and a"
  explain "cloud folder only if the cloud is your own."
  ask decrypted "Folder for the decrypted copies" "./decrypted-vaults"
}
write_decrypted() {
  printf '# The decrypted copies - plain text: a disk you trust.\n'
  printf "DECRYPTED_VAULTS='%s'\n\n" "$decrypted"
}

ask_ram() {
  heading "Memory"
  explain "During a backup a vault's notes lie decrypted in memory, never on a disk. It has to hold every note and"
  explain "canvas of the largest vault (pictures and other files do not go there): 1g is plenty for most vaults."
  while :; do
    ask ram_disk "Memory for a backup (e.g. 512m, 1g, 2g)" "1g"
    case "$ram_disk" in *[0-9][mMgG]) break ;; *) say "A size such as 512m or 1g, please." ;; esac
  done
}
write_ram() {
  printf '# The memory a vault'"'"'s notes lie in, decrypted, during a backup.\n'
  printf "RAM_DISK='%s'\n\n" "$ram_disk"
}

ask_allow() {
  heading "A NAS in your network"
  explain "Backups can also go to a cloud location (sftp, S3, rclone). One inside your own network - a NAS - is refused"
  explain "unless named here, so a backup task cannot reach into your network. Comma separated; empty for none."
  ask allow_hosts "Hosts in your network allowed as a backup location" ""
}
write_allow() {
  printf '# Hosts in this network a backup task may name as its location, comma separated.\n'
  printf "MYCEL_BACKUP_ALLOW_HOSTS='%s'\n\n" "$allow_hosts"
}

ask_owner() {
  heading "File owner"
  explain "The user and group id the backup server runs as and that own its folders. 1000 is the first user on most"
  explain "systems; 'id' shows yours."
  ask puid "User id" "1000"
  ask pgid "Group id" "1000"
}
write_owner() {
  printf '# The user and group it runs as; they own its folders.\n'
  printf "PUID='%s'\n" "$puid"
  printf "PGID='%s'\n\n" "$pgid"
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

# Kept, a .env is only added to: what it lacks is asked for, everything in it stays. The sync server's settings in the
# same file are always kept - written anew, they would be gone.
update=false
if [ -f "$ENV_FILE" ] && has MYCEL_SERVER; then
  say ""
  if has MYCEL_JWT_SECRET; then
    say "This folder has a backup server's settings already, in the .env it shares with the sync server. It is kept,"
    say "and only the settings the backup server lacks are asked for and added."
    update=true
  else
    say "This folder has a backup server's settings already. Kept, they stay as they are, and only the settings they"
    say "lack are asked for and added - after an update, those the new version brought. Otherwise they are written"
    say "anew, the old ones kept."
    if confirm "Keep them?" "y"; then update=true; fi
  fi
elif [ -f "$ENV_FILE" ]; then
  say ""
  say "This folder has the sync server's settings (.env). The backup server can live beside it: its settings are"
  say "added to the same file, nothing in it changes."
  confirm "Add the backup server here?" "y" || exit 1
  update=true
fi
# A backup server installed before: no invitation to make, and a restart rather than a start.
installed=false
if [ "$update" = true ] && has MYCEL_SERVER; then installed=true; fi

if [ "$update" = false ]; then
  tag=latest
  for setting in $SETTINGS; do "ask_${setting%%:*}"; done
  if [ -f "$ENV_FILE" ]; then keep_copy; fi
  umask 077
  {
    printf '# The backup server, written by the Mycel installer on %s. Explained in docs/backup.env and docs/BACKUP.md.\n\n' "$(date)"
    for setting in $SETTINGS; do "write_${setting%%:*}"; done
  } >"$ENV_FILE"
  umask 022
  say ""
  say "Settings written to $target/$ENV_FILE (readable only by you)."
else
  # Beside a sync server, the version it runs is the one suggested.
  tag=$(current MYCEL_BACKUP_TAG)
  if [ -z "$tag" ]; then tag=$(current MYCEL_TAG); fi
  tag=${tag:-latest}
  missing=""
  added=""
  for setting in $SETTINGS; do
    which=${setting%%:*}
    key=${setting#*:}
    if [ "$which" = tag ] && has MYCEL_BACKUP_TAG; then
      # Asked every time: running the installer again is also how it changes between stable and newest.
      before=$tag
      ask_tag
      if [ "$tag" != "$before" ]; then
        keep_copy
        replace MYCEL_BACKUP_TAG "$tag"
        say "The version is $(version_word "$tag") now."
      fi
      continue
    fi
    # What the file has stays - beside the sync server, its PUID and PGID are the backup server's too.
    if has "$key"; then continue; fi
    "ask_$which"
    missing="$missing $which"
    added="$added $key"
    if [ "$which" = owner ]; then added="$added PGID"; fi
  done
  say ""
  if [ -n "$missing" ]; then
    keep_copy
    {
      if [ "$installed" = true ]; then
        printf '\n# Added by the Mycel backup installer on %s. Explained in docs/backup.env and docs/BACKUP.md.\n\n' "$(date)"
      else
        printf '\n# The backup server, added by the Mycel installer on %s. Explained in docs/backup.env and docs/BACKUP.md.\n\n' "$(date)"
      fi
      for which in $missing; do "write_$which"; done
    } >>"$ENV_FILE"
    say "Added to $target/$ENV_FILE:$added"
  else
    say "$target/$ENV_FILE has every setting this version knows."
  fi
fi

heading "Download"
from=$(compose_source)
download "$from" "$COMPOSE_FILE.new" || fail "could not download $from"
mv "$COMPOSE_FILE.new" "$COMPOSE_FILE"
say "Downloaded $COMPOSE_FILE into $target, from $from."

heading "Start"
if [ "$installed" = true ]; then start_question="Fetch the image and restart the backup server now?"
else start_question="Start the backup server now?"
fi
if [ "$have_docker" = true ] && confirm "$start_question" "y"; then
  compose pull
  compose up -d
  say ""
  say "The backup server runs."
  if [ "$installed" = false ] && confirm "Make an invitation now - for connecting one vault to it?" "y"; then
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
  say "Start it later, in $target, with: docker compose -f $COMPOSE_FILE pull && docker compose -f $COMPOSE_FILE up -d"
fi

heading "Next"
say "  - Another invitation:  docker compose -f $COMPOSE_FILE exec mycel-backup mycel-backup invite <name>"
say "  - Its state:           docker compose -f $COMPOSE_FILE exec mycel-backup mycel-backup status"
say "  - Update it:           docker compose -f $COMPOSE_FILE pull && docker compose -f $COMPOSE_FILE up -d"
say "  - Settings a new version brought, or another version: run this installer again here."
say "  - Everything else:     https://github.com/johnnyjack123/mycel-dev/blob/main/docs/BACKUP.md"
