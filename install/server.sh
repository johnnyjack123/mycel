#!/usr/bin/env bash
# Installs the Mycel sync server: downloads its compose file, asks for its settings one by one and writes them to a
# .env next to it, then starts it if you like and makes the first invite code. Run it where the server should live:
#
#   curl -fsSL https://raw.githubusercontent.com/johnnyjack123/mycel/main/install/server.sh -o install-server.sh
#   bash install-server.sh
#
# Doing the same by hand is described in docs/SERVER.md.
set -euo pipefail

REPO_RAW="https://raw.githubusercontent.com/johnnyjack123/mycel/${MYCEL_REF:-main}"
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

# ask_links - sets links ("on" or empty) and public_url (an address or empty).
ask_links() {
  heading "Links"
  explain "A note or a folder can be shared through a link anyone opens in a browser, without an account - to read or"
  explain "to edit, as its owner chooses. The server then serves the page such a link opens, and has to be reachable"
  explain "from wherever links are opened: from the internet, most likely, through a reverse proxy with TLS (https)."
  explain "That page comes from this server: one taken over could serve a page that reads the notes of the links"
  explain "opened on it - never an account, its other notes or its keys."
  links=""
  public_url=""
  if confirm "Allow sharing through links?" "n"; then
    links="on"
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
    say ""
    say "Behind a reverse proxy, let it pass WebSocket upgrades on /link/ as well. Opened offline, a link's page"
    say "needs https: browsers keep a page for offline use only from a secure address."
  fi
}

compose() {
  if docker compose version >/dev/null 2>&1; then docker compose "$@"
  elif command -v docker-compose >/dev/null 2>&1; then docker-compose "$@"
  else return 127
  fi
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

if [ -f "$ENV_FILE" ]; then
  say ""
  say "There is a .env here already."
  if confirm "Keep it and only download the compose file?" "y"; then keep_env=true; else keep_env=false; fi
else
  keep_env=false
fi

heading "Download"
download "$REPO_RAW/$COMPOSE_FILE" "$COMPOSE_FILE.new" || fail "could not download $REPO_RAW/$COMPOSE_FILE"
mv "$COMPOSE_FILE.new" "$COMPOSE_FILE"
say "Downloaded $COMPOSE_FILE into $target."

if [ "$keep_env" = false ]; then
  heading "Signing key"
  explain "The server signs the sign-in tokens of your devices with a secret of at least 32 characters. Nobody needs"
  explain "to know it, and changing it later signs every device out. A random one was made for you:"
  suggestion=$(random_secret)
  say ""
  say "  $suggestion"
  say ""
  while :; do
    ask jwt_secret "Signing key (Enter takes the one above)" "$suggestion"
    [ "${#jwt_secret}" -ge 32 ] && break
    say "It needs at least 32 characters."
  done

  heading "Port"
  explain "The port on this machine the server listens on. Your devices connect to ws://<this machine>:<port>, or to"
  explain "wss://<your domain> through a reverse proxy."
  while :; do
    ask port "Port" "1234"
    case "$port" in ''|*[!0-9]*) say "A number, please." ;; *) break ;; esac
  done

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
    say "  - passes WebSocket upgrades on the paths /vault/ and /relay (and /link/, with links on - asked below);"
    say "  - takes request bodies of 64 MB (nginx: client_max_body_size 64m;)."
  fi

  heading "Accounts"
  explain "invite: an account is made only with an invite code, which you create on this machine and pass on."
  explain "open:   anyone who reaches the server can make an account - then set a storage limit below."
  while :; do
    ask registration "Registration (invite/open)" "invite"
    case "$registration" in invite|open) break ;; *) say "invite or open, please." ;; esac
  done

  ask_links

  heading "Limits"
  explain "How much one account may store, in MB: its files and the history of its notes. Empty means no limit."
  if [ "$registration" = open ]; then quota_default="2048"; else quota_default=""; fi
  while :; do
    ask quota "Storage per account in MB" "$quota_default"
    case "$quota" in *[!0-9]*) say "A number, or empty." ;; *) break ;; esac
  done
  explain "The largest single file (picture, PDF, ...) the server takes, in MB. Larger files stay on their device."
  while :; do
    ask max_file "Largest file in MB" "100"
    case "$max_file" in ''|*[!0-9]*) say "A number, please." ;; *) break ;; esac
  done
  explain "How many days a device stays signed in without being used."
  while :; do
    ask ttl_days "Days signed in" "30"
    case "$ttl_days" in ''|*[!0-9]*) say "A number, please." ;; *) break ;; esac
  done

  heading "File owner"
  explain "The user and group id the server runs as and that own ./data. 1000 is the first user on most systems;"
  explain "'id' shows yours."
  ask puid "User id" "1000"
  ask pgid "Group id" "1000"

  if [ -f "$ENV_FILE" ]; then cp "$ENV_FILE" "$ENV_FILE.backup-$(date +%Y%m%d-%H%M%S)"; say "The old .env was kept as a copy beside it."; fi
  umask 077
  {
    printf '# Written by the Mycel installer on %s. Explained in docs/server.env and docs/SERVER.md.\n\n' "$(date)"
    printf '# Signs the sign-in tokens of your devices. Changing it signs every device out.\n'
    printf "MYCEL_JWT_SECRET='%s'\n\n" "$jwt_secret"
    printf '# The port the server is published on.\n'
    printf "PORT='%s'\n\n" "$port"
    printf '# The reverse proxy in front of the server, as the server sees it; empty without one.\n'
    printf "MYCEL_TRUST_PROXY='%s'\n\n" "$trust_proxy"
    printf '# invite: accounts only with a code from "mycel invite"; open: anyone who reaches the server.\n'
    printf "MYCEL_REGISTRATION='%s'\n\n" "$registration"
    printf '# on: notes and folders may be shared through a link anyone opens in a browser; off unless set.\n'
    printf "MYCEL_LINKS='%s'\n\n" "$links"
    printf '# The address guests open links at; empty: the one the device making a link uses.\n'
    printf "MYCEL_PUBLIC_URL='%s'\n\n" "$public_url"
    printf '# What one account may store, in MB; empty: no limit.\n'
    printf "MYCEL_QUOTA_MB='%s'\n\n" "$quota"
    printf '# The largest file the server takes, in MB.\n'
    printf "MYCEL_MAX_FILE_MB='%s'\n\n" "$max_file"
    printf '# How long a device stays signed in without being used, in seconds.\n'
    printf "MYCEL_TOKEN_TTL='%s'\n\n" "$((ttl_days * 86400))"
    printf '# A log line per document frame. Noisy.\n'
    printf "MYCEL_LOG_UPDATES='false'\n\n"
    printf '# The user and group the server runs as; they own ./data.\n'
    printf "PUID='%s'\n" "$puid"
    printf "PGID='%s'\n" "$pgid"
  } >"$ENV_FILE"
  umask 022
  say ""
  say "Settings written to $target/$ENV_FILE (readable only by you)."
fi

# A .env kept from before links (1.1) is asked about them once; everything else in it stays.
if [ "$keep_env" = true ] && ! grep -q '^MYCEL_LINKS=' "$ENV_FILE"; then
  ask_links
  {
    printf '\n# on: notes and folders may be shared through a link anyone opens in a browser; off unless set.\n'
    printf "MYCEL_LINKS='%s'\n" "$links"
    if ! grep -q '^MYCEL_PUBLIC_URL=' "$ENV_FILE"; then
      printf '\n# The address guests open links at; empty: the one the device making a link uses.\n'
      printf "MYCEL_PUBLIC_URL='%s'\n" "$public_url"
    fi
  } >>"$ENV_FILE"
  say "Added to $target/$ENV_FILE."
fi

port_now=$(sed -n "s/^PORT='\{0,1\}\([0-9]*\)'\{0,1\}$/\1/p" "$ENV_FILE" | head -n 1)
port_now=${port_now:-1234}

heading "Start"
if [ "$have_docker" = true ] && confirm "Start the server now?" "y"; then
  compose pull
  compose up -d
  say ""
  say "The server runs. Your devices connect to ws://<this machine>:$port_now - or wss://<your domain> through your proxy."
  if grep -q "^MYCEL_REGISTRATION='\{0,1\}invite" "$ENV_FILE" && confirm "Make an invite code for the first account now?" "y"; then
    for attempt in 1 2 3 4 5 6 7 8 9 10; do
      if compose exec -T mycel mycel invite; then break; fi
      [ "$attempt" = 10 ] && say "The server did not answer yet; make one later with: docker compose exec mycel mycel invite"
      sleep 2
    done
  fi
else
  say "Start it later, in $target, with: docker compose up -d"
fi

heading "Next"
say "  - In Obsidian: install Mycel, enter the server's address and create an account with the invite code."
say "  - Another invite code:  docker compose exec mycel mycel invite"
say "  - Update the server:    docker compose pull && docker compose up -d"
say "  - Your data lies in $target/data - back it up along with .env."
say "  - Everything else: https://github.com/johnnyjack123/mycel/blob/main/docs/SERVER.md"
