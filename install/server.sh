#!/usr/bin/env bash
# Installs the Mycel sync server, or brings one up to date: downloads its compose file, asks for its settings one by
# one and writes them to a .env next to it, then starts it if you like and makes the first invite code. Run it where
# the server should live:
#
#   curl -fsSL https://raw.githubusercontent.com/johnnyjack123/mycel/1.2.2/install/server.sh -o install-server.sh
#   bash install-server.sh
#
# Run again in the same folder, it keeps the .env there and asks only about the settings it lacks - those a newer
# version brought - and which version to run. Doing the same by hand is described in docs/SERVER.md.
set -euo pipefail

# The release this installer belongs to: the README gives its address at that release's tag. Each release names its
# own (scripts/settings.mjs check).
RELEASE="1.2.2"
COMPOSE_FILE="docker-compose.yml"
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

random_secret() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -base64 48 | tr -d '\r\n'
  else head -c 48 /dev/urandom | base64 | tr -d '\r\n'
  fi
}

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
  if docker compose version >/dev/null 2>&1; then docker compose "$@"
  elif command -v docker-compose >/dev/null 2>&1; then docker-compose "$@"
  else return 127
  fi
}

# --- the .env as it is ------------------------------------------------------------------------------------------
# has KEY - the .env sets KEY or names it in a comment: one made by hand from docs/server.env leaves the optional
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
# has it. A new setting goes here, into docker-compose.yml and into docs/server.env, whose keys a release's notes list
# when they are new (scripts/settings.mjs).
SETTINGS="tag:MYCEL_TAG secret:MYCEL_JWT_SECRET port:PORT proxy:MYCEL_TRUST_PROXY registration:MYCEL_REGISTRATION
  links:MYCEL_LINKS public_url:MYCEL_PUBLIC_URL quota:MYCEL_QUOTA_MB max_file:MYCEL_MAX_FILE_MB ttl:MYCEL_TOKEN_TTL
  log:MYCEL_LOG_UPDATES owner:PUID"

version_word() { case "$1" in '' | latest) printf 'stable' ;; edge) printf 'newest' ;; *) printf '%s' "$1" ;; esac; }

ask_tag() {
  heading "Version"
  explain "stable: the newest release - the one Obsidian installs on your devices. For a server anyone relies on."
  explain "newest: every change as it is made, neither released nor audited yet - to try what comes next, on a server"
  explain "        of its own. Its devices run the plugin's development build: the pre-release latest-build on"
  explain "        https://github.com/johnnyjack123/mycel-dev/releases, installed by hand."
  explain "A release's version (1.1, 1.1.0) keeps the server at it."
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
  printf "MYCEL_TAG='%s'\n\n" "$tag"
}

ask_secret() {
  heading "Signing key"
  explain "The server signs the sign-in tokens of your devices with a secret of at least 32 characters. Nobody needs"
  explain "to know it, and changing it later signs every device out. A random one was made for you:"
  local suggestion
  suggestion=$(random_secret)
  say ""
  say "  $suggestion"
  say ""
  while :; do
    ask jwt_secret "Signing key (Enter takes the one above)" "$suggestion"
    [ "${#jwt_secret}" -ge 32 ] && break
    say "It needs at least 32 characters."
  done
}
write_secret() {
  printf '# Signs the sign-in tokens of your devices. Changing it signs every device out.\n'
  printf "MYCEL_JWT_SECRET='%s'\n\n" "$jwt_secret"
}

ask_port() {
  heading "Port"
  explain "The port on this machine the server listens on. Your devices connect to ws://<this machine>:<port>, or to"
  explain "wss://<your domain> through a reverse proxy."
  while :; do
    ask port "Port" "1234"
    case "$port" in '' | *[!0-9]*) say "A number, please." ;; *) break ;; esac
  done
}
write_port() {
  printf '# The port the server is published on.\n'
  printf "PORT='%s'\n\n" "$port"
}

ask_proxy() {
  heading "Reverse proxy"
  explain "A reverse proxy (Nginx Proxy Manager, Caddy, Traefik, ...) gives the server a domain with TLS (wss://)."
  explain "Recommended as soon as the server is reachable from the internet."
  trust_proxy=""
  if confirm "Will a reverse proxy be in front of the server?" "n"; then
    explain "The server must know the proxy's address, as the server's container sees it: an address (172.18.0.2), a"
    explain "subnet (172.18.0.0/16), several separated by commas, or 'loopback'. Without it every request seems to"
    explain "come from the proxy, and ten wrong passwords from anyone block everybody's sign-in."
    while [ -z "$trust_proxy" ]; do ask trust_proxy "The proxy's address or subnet" ""; done
    say ""
    say "Set up the proxy so that it:"
    say "  - forwards to port $port of this machine, plain http/ws (the server speaks no TLS itself);"
    say "  - passes WebSocket upgrades on the paths /vault/ and /relay (and /link/, with links on);"
    say "  - takes request bodies of 64 MB (nginx: client_max_body_size 64m;)."
  fi
}
write_proxy() {
  printf '# The reverse proxy in front of the server, as the server sees it; empty without one.\n'
  printf "MYCEL_TRUST_PROXY='%s'\n\n" "$trust_proxy"
}

ask_registration() {
  heading "Accounts"
  explain "invite: an account is made only with an invite code, which you create on this machine and pass on."
  explain "open:   anyone who reaches the server can make an account - then set a storage limit below."
  while :; do
    ask registration "Registration (invite/open)" "invite"
    case "$registration" in invite | open) break ;; *) say "invite or open, please." ;; esac
  done
}
write_registration() {
  printf '# invite: accounts only with a code from "mycel invite"; open: anyone who reaches the server.\n'
  printf "MYCEL_REGISTRATION='%s'\n\n" "$registration"
}

ask_links() {
  heading "Links"
  explain "A note or a folder can be shared through a link anyone opens in a browser, without an account - to read or"
  explain "to edit, as its owner chooses. The server then serves the page such a link opens, and has to be reachable"
  explain "from wherever links are opened: from the internet, most likely, through a reverse proxy with TLS (https)."
  explain "That page comes from this server: one taken over could serve a page that reads the notes of the links"
  explain "opened on it - never an account, its other notes or its keys."
  links=""
  if confirm "Allow sharing through links?" "n"; then
    links="on"
    say ""
    say "Behind a reverse proxy, let it pass WebSocket upgrades on /link/ as well. Opened offline, a link's page"
    say "needs https: browsers keep a page for offline use only from a secure address."
  fi
}
write_links() {
  printf '# on: notes and folders may be shared through a link anyone opens in a browser; off unless set.\n'
  printf "MYCEL_LINKS='%s'\n\n" "$links"
}

ask_public_url() {
  public_url=""
  [ "$links" = on ] || return 0
  explain "The address guests open links at, if it differs from the one your devices use - a device may reach the"
  explain "server by an address of your home network that no guest can. Empty: the address of the device making a link."
  while :; do
    ask public_url "Address for guests (https://...)" ""
    case "$public_url" in
      '') break ;;
      http://*\?* | https://*\?* | http://*\#* | https://*\#*) say "An address without ? or #, please." ;;
      http://* | https://*) break ;;
      *) say "An address starting with https://, or empty." ;;
    esac
  done
  while [ "${public_url%/}" != "$public_url" ]; do public_url="${public_url%/}"; done
  case "$public_url" in
    http://localhost* | http://127.0.0.1* | 'http://[::1]'*) ;;
    http://*) say "Note: over http:// a link's page loads and opens nothing - browsers allow its encryption only on https://." ;;
  esac
}
write_public_url() {
  printf '# The address guests open links at; empty: the one the device making a link uses.\n'
  printf "MYCEL_PUBLIC_URL='%s'\n\n" "$public_url"
}

ask_quota() {
  heading "Storage"
  explain "How much one account may store, in MB: its files and the history of its notes. Empty means no limit."
  local suggested=""
  if [ "$registration" = open ]; then suggested="2048"; fi
  while :; do
    ask quota "Storage per account in MB" "$suggested"
    case "$quota" in *[!0-9]*) say "A number, or empty." ;; *) break ;; esac
  done
}
write_quota() {
  printf '# What one account may store, in MB; empty: no limit.\n'
  printf "MYCEL_QUOTA_MB='%s'\n\n" "$quota"
}

ask_max_file() {
  heading "Largest file"
  explain "The largest single file (picture, PDF, ...) the server takes, in MB. Larger files stay on their device."
  while :; do
    ask max_file "Largest file in MB" "100"
    case "$max_file" in '' | *[!0-9]*) say "A number, please." ;; *) break ;; esac
  done
}
write_max_file() {
  printf '# The largest file the server takes, in MB.\n'
  printf "MYCEL_MAX_FILE_MB='%s'\n\n" "$max_file"
}

ask_ttl() {
  heading "Signed in"
  explain "How many days a device stays signed in without being used."
  while :; do
    ask ttl_days "Days signed in" "30"
    case "$ttl_days" in '' | *[!0-9]*) say "A number, please." ;; *) break ;; esac
  done
}
write_ttl() {
  printf '# How long a device stays signed in without being used, in seconds.\n'
  printf "MYCEL_TOKEN_TTL='%s'\n\n" "$((ttl_days * 86400))"
}

# Not asked: only for looking into a problem.
ask_log() { :; }
write_log() {
  printf '# A log line per document frame. Noisy.\n'
  printf "MYCEL_LOG_UPDATES='false'\n\n"
}

ask_owner() {
  heading "File owner"
  explain "The user and group id the server runs as and that own ./data. 1000 is the first user on most systems;"
  explain "'id' shows yours."
  ask puid "User id" "1000"
  ask pgid "Group id" "1000"
}
write_owner() {
  printf '# The user and group the server runs as; they own ./data.\n'
  printf "PUID='%s'\n" "$puid"
  printf "PGID='%s'\n\n" "$pgid"
}

# --- start ------------------------------------------------------------------------------------------------------
say "${bold}Mycel sync server - installer${reset}"
explain "Every question shows its default in brackets: press Enter to take it."

have_docker=true
if ! command -v docker >/dev/null 2>&1 || ! compose version >/dev/null 2>&1; then
  have_docker=false
  say ""
  say "Docker with its compose plugin was not found. The installer can still write the files; install Docker"
  say "(https://docs.docker.com/engine/install/) and start the server afterwards with: docker compose up -d"
  confirm "Go on without Docker for now?" "y" || exit 1
fi

heading "Where"
explain "The folder the server lives in: its compose file, its settings (.env) and its data folder (./data)."
ask target "Install into" "$PWD"
mkdir -p "$target" || fail "cannot create $target"
cd "$target"
target=$(pwd)

# Kept, a .env is only added to: what it lacks is asked for, everything in it stays.
update=false
if [ -f "$ENV_FILE" ]; then
  say ""
  if has MYCEL_SERVER; then
    # The backup server's settings share this file; written anew, they would be gone.
    say "There is a .env here already, with the backup server's settings in it. It is kept, and only the settings"
    say "the sync server lacks are asked for and added."
    update=true
  else
    say "There is a .env here already. Kept, it stays as it is, and only the settings it lacks are asked for and"
    say "added - after an update, those the new version brought. Otherwise it is written anew, the old one kept."
    if confirm "Keep it?" "y"; then update=true; fi
  fi
fi
# A server installed before: no invite code to make, and a restart rather than a start.
installed=false
if [ "$update" = true ] && has MYCEL_JWT_SECRET; then installed=true; fi

if [ "$update" = false ]; then
  tag=latest
  for setting in $SETTINGS; do "ask_${setting%%:*}"; done
  if [ -f "$ENV_FILE" ]; then keep_copy; fi
  umask 077
  {
    printf '# Written by the Mycel installer on %s. Explained in docs/server.env and docs/SERVER.md.\n\n' "$(date)"
    for setting in $SETTINGS; do "write_${setting%%:*}"; done
  } >"$ENV_FILE"
  umask 022
  say ""
  say "Settings written to $target/$ENV_FILE (readable only by you)."
else
  # What the questions below go by, as the .env has it.
  tag=$(current MYCEL_TAG); tag=${tag:-latest}
  port=$(current PORT); port=${port:-1234}
  registration=$(current MYCEL_REGISTRATION); registration=${registration:-invite}
  links=$(current MYCEL_LINKS)
  missing=""
  added=""
  for setting in $SETTINGS; do
    which=${setting%%:*}
    key=${setting#*:}
    if [ "$which" = tag ] && has MYCEL_TAG; then
      # Asked every time: running the installer again is also how a server changes between stable and newest.
      before=$tag
      ask_tag
      if [ "$tag" != "$before" ]; then
        keep_copy
        replace MYCEL_TAG "$tag"
        say "The version is $(version_word "$tag") now."
      fi
      continue
    fi
    if has "$key"; then continue; fi
    # Without links nobody needs an address for them.
    if [ "$which" = public_url ] && [ "$links" != on ]; then continue; fi
    "ask_$which"
    missing="$missing $which"
    added="$added $key"
    if [ "$which" = owner ]; then added="$added PGID"; fi
  done
  say ""
  if [ -n "$missing" ]; then
    keep_copy
    {
      printf '\n# Added by the Mycel installer on %s. Explained in docs/server.env and docs/SERVER.md.\n\n' "$(date)"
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

port_now=$(current PORT)
port_now=${port_now:-1234}

heading "Start"
if [ "$installed" = true ]; then start_question="Fetch the image and restart the server now?"
else start_question="Start the server now?"
fi
if [ "$have_docker" = true ] && confirm "$start_question" "y"; then
  compose pull
  compose up -d
  say ""
  say "The server runs. Your devices connect to ws://<this machine>:$port_now - or wss://<your domain> through your proxy."
  if [ "$installed" = false ] && [ "$(current MYCEL_REGISTRATION)" != open ] &&
    confirm "Make an invite code for the first account now?" "y"; then
    for attempt in 1 2 3 4 5 6 7 8 9 10; do
      if compose exec -T mycel mycel invite; then break; fi
      [ "$attempt" = 10 ] && say "The server did not answer yet; make one later with: docker compose exec mycel mycel invite"
      sleep 2
    done
  fi
else
  say "Start it later, in $target, with: docker compose pull && docker compose up -d"
fi

heading "Next"
say "  - In Obsidian: install Mycel, enter the server's address and create an account with the invite code."
say "  - Another invite code:  docker compose exec mycel mycel invite"
say "  - Update the server:    docker compose pull && docker compose up -d"
say "  - Settings a new version brought, or another version: run this installer again here."
say "  - Your data lies in $target/data - back it up along with .env."
say "  - Everything else: https://github.com/johnnyjack123/mycel-dev/blob/main/docs/SERVER.md"
