#!/bin/sh
# The repositories of the person's teams. Each has a folder that is only read and kept up to date. Whoever changes something does
# it in a copy of their own, so that two chats never see each other's half-made work.
#   repo sync                    brings what is new, and says how each one is
#   repo open FOLDER             makes a copy and prints where it is
#   repo save COPY "MESSAGE"     publishes what changed in it
#   repo propose COPY "MESSAGE"  opens a merge or pull request with it
set -eu
list=${REPO_LIST:-/catalog/repos} home=${REPO_HOME:-$HOME/repos} tab=$(printf '\t')
export LC_ALL=C.UTF-8 GIT_TERMINAL_PROMPT=0 GIT_EDITOR=true
fail() { echo "$*" >&2; exit 1; }
usage() { sed -n 's/^#   //p' "$0" >&2; exit 2; }
# One at a time in a repository. The system lets go of it if this is cut short.
turn() { exec 9> "$1"; flock -w 900 9 || fail "Something else is still working on it. Try again later."; }
base() { git symbolic-ref -q --short refs/remotes/origin/HEAD || fail "The repository is empty. It needs a first file, such as a README."; }

one() { # URL FOLDER
  if [ ! -d "$2/.git" ]; then
    next=$home/.copies/.clone; mkdir -p "$(dirname "$2")"; rm -rf "$next"
    case $1 in https:*) from=$1.git;; *) from=$1;; esac # GitLab would send us there, without the sign-in
    # What each file was before comes only when somebody asks for it.
    said=$(timeout 1800 git clone -q --filter=blob:none --single-branch --no-tags "$from" "$next" 2>&1) || { printf '%s\n' "$said" | grep -v '^warning:' >&2; exit 1; }
    (cd "$next"; base > /dev/null) || exit 1 # cloned again the next time
    git -C "$next" config gc.autoDetach false; git -C "$next" config maintenance.autoDetach false # or they would keep our turn
    mv "$next" "$2"
  fi
  cd "$2"; turn .git/maloka-turn
  find .git -name '*.lock' -mmin +15 -delete # of a git that was cut short
  if [ -z "$(find .git/maloka-looked -mmin -60 2> /dev/null)" ]; then # its main branch can be another one by now
    main=$(timeout 60 git ls-remote --symref origin HEAD | sed -n "s|^ref: refs/heads/\(.*\)${tab}HEAD\$|\1|p")
    if [ -n "$main" ] && [ "origin/$main" != "$(base)" ]; then
      [ -z "$(git log -1 --format=%h "$(base)..")" ] || fail "Its main branch is now $main, and $2 has changes that nobody published."
      git remote set-branches origin "$main"; timeout 300 git fetch -q origin
      git switch -q "$main"; git symbolic-ref refs/remotes/origin/HEAD "refs/remotes/origin/$main"
    fi
    touch .git/maloka-looked
  fi
  timeout 300 git fetch -q origin
  to=$(base)
  git merge -q --ff-only "$to" > /dev/null 2>&1 || fail "Somebody changed files in $2 itself, so it is not up to date. Publish them with: sh /catalog/repo save $2 \"what changed\""
  tidy -mtime +7
}

tidy() { # [WHICH], removes the copies that find gives if nothing in them would be lost
  git worktree list --porcelain | sed -n 's/^worktree //p' | while read -r copy; do
    case $copy in "$home"/.copies/*) ;; *) continue;; esac
    if [ -n "$(find "$copy" -maxdepth 0 "$@" 2> /dev/null)" ] && [ -z "$(git -C "$copy" status --porcelain)" ] && git merge-base --is-ancestor "$(git -C "$copy" rev-parse HEAD)" "$(base)"; then
      git worktree remove "$copy"
    fi
  done
}

forget() { # FOLDER, of a repository that the teams no longer have. It stays if something in it was not published.
  cd "$home/$1" 2> /dev/null || return 0
  turn .git/maloka-turn
  tidy
  [ "$(git worktree list | wc -l)" -eq 1 ] && [ -z "$(git status --porcelain)" ] && [ -z "$(git log -1 --format=%h "$(base)..")" ] || return 0
  cd /; rm -rf "${home:?}/$1"
}

sync() {
  mkdir -p "$home/.copies"; turn "$home/.turn"
  touch "$home/.known"
  while read -r folder; do
    sed 1d "$list" | cut -f2 | grep -qxF -- "$folder" || (forget "$folder") || true
  done < "$home/.known"
  # With those that had to stay, for the next time.
  { sed 1d "$list" | cut -f2; while read -r folder; do [ ! -d "$home/$folder" ] || echo "$folder"; done < "$home/.known"; } | sort -u > "$home/.known.next"
  mv "$home/.known.next" "$home/.known"
  while read -r folder; do sed 1d "$list" | cut -f2 | grep -qxF -- "$folder" || printf 'kept\t%s\n' "$folder"; done < "$home/.known"
  sed 1d "$list" | while IFS=$tab read -r url folder; do
    if said=$(sh "$0" .one "$url" "$home/$folder" 2>&1 < /dev/null 9>&-); then how=ok; else how=$(printf '%s' "$said" | tr '\n\t' '  ' | tail -c 400); fi
    printf '%s\t%s\n' "$url" "$how"
  done
}

inside() { # goes to a copy, or to the folder itself, and waits for the turn
  cd "$1" 2> /dev/null && copy=$(git rev-parse --show-toplevel 2> /dev/null) || fail "There is no copy in $1."
  cd "$copy"; main=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
  case $main in "$home"/*) ;; *) fail "$1 is not of a team's repository.";; esac
  turn "$main/.git/maloka-turn"
}

commit() { # MESSAGE
  git add -A
  if { git diff --cached; git log -p "$to..HEAD"; } | grep '^+' | grep -qiE -e '-----BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_[a-z0-9]{20}|github_pat_|glpat-|sk-[a-z0-9_-]{20}|AKIA[0-9A-Z]{16}|xox[a-z]-[0-9a-z]'; then
    fail "Not published: there is a password or a key in it. Take it out."
  fi
  if git diff --cached | grep -qE '^\+(<<<<<<<|>>>>>>>) '; then fail "Not published: the marks of a conflict are still in a file."; fi
  me=$(sed -n '1s/\t.*//p' "$list") mail=$(sed -n '1s/.*\t//p' "$list")
  git config user.name "$me"; git config user.email "$mail"
  if [ -d "$(git rev-parse --git-path rebase-merge)" ]; then git rebase --continue > /dev/null 2>&1 || clash
  elif ! git diff --cached --quiet; then git commit -q -m "$1"; fi
}

clash() { fail "Others changed the same lines. Correct these files in $copy, keeping what both say, and use the same command again: $(git diff --name-only --diff-filter=U | tr '\n' ' ')"; }
renew() { timeout 300 git fetch -q origin && { git rebase -q "$to" > /dev/null 2>&1 || clash; }; }

save() { # MESSAGE
  to=$(base); commit "$1"; renew
  for try in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    [ -n "$(git log -1 --format=%h "$to..HEAD")" ] || { echo "Nothing changed in $copy."; return; }
    sent=$(git rev-parse HEAD)
    if said=$(timeout 300 git push -q origin "$sent:refs/heads/${to#origin/}" 2>&1); then
      echo "Published: $1"
      [ "$copy" != "$main" ] || return 0
      cd "$main"
      if [ "$(git -C "$copy" rev-parse HEAD)" != "$sent" ] || ! git worktree remove "$copy" 2> /dev/null; then echo "Something else changed in $copy meanwhile. It is still there."; fi
      git merge -q --ff-only "$to" > /dev/null 2>&1 || true
      return
    fi
    case $said in
      *'fetch first'*|*non-fast-forward*|*'cannot lock ref'*|*'failed to update ref'*|*'incorrect old value'*) sleep "0.$(( ($$ + try * 37) % 9 ))"; renew;; # somebody else was first
      *rotected\ branch*|*GH0*|*'not allowed to push'*) echo "Nobody publishes there directly."; propose "$1"; return;;
      *) fail "Not published, and it is still in $copy: $said";;
    esac
  done
  fail "Not published, and it is still in $copy: too many people are publishing at once. Try again."
}

send() { # [OPTIONS OF PUSH], sends the branch of a request, with what others added to it
  for try in 1 2 3; do
    if said=$(timeout 300 git push --force-with-lease="$branch:$(git rev-parse -q --verify "refs/maloka/$branch" || true)" "$@" origin "HEAD:refs/heads/$branch" 2>&1); then
      git update-ref "refs/maloka/$branch" HEAD; printf '%s' "$said"; return
    fi
    case $said in *'stale info'*) ;; *) break;; esac
    gone=0; timeout 60 git ls-remote --exit-code origin "refs/heads/$branch" > /dev/null || gone=$?
    if [ $gone = 2 ]; then git update-ref -d "refs/maloka/$branch"; continue; fi # merged, and what follows is a new request
    timeout 300 git fetch -q origin "$branch" || break
    git update-ref "refs/maloka/$branch" FETCH_HEAD
    git rebase -q FETCH_HEAD > /dev/null 2>&1 || clash
  done
  printf '%s' "$said"; return 1
}

propose() { # MESSAGE
  to=$(base); commit "$1"; renew
  [ -n "$(git log -1 --format=%h "$to..HEAD")" ] || { echo "Nothing changed in $copy."; return; }
  branch=$(git branch --show-current)
  case $branch in assistant/*) ;; *) branch=assistant/$(date +%Y%m%d)-$(od -An -N5 -tx1 /dev/urandom | tr -d ' '); git switch -q -c "$branch";; esac
  title=$(printf '%s' "$1" | head -1) url=$(git remote get-url origin) url=${url%.git}
  case $url in
    https://github.com/*)
      said=$(send) || fail "Not published, and it is still in $copy: $said"
      said=$(python3 -c 'import json, sys; print(json.dumps(dict(zip(("title", "head", "base", "body"), sys.argv[1:]))))' "$title" "$branch" "${to#origin/}" "$1" |
        curl -sS -H "Authorization: Bearer ${GH_TOKEN:-}" -H 'Accept: application/vnd.github+json' -d @- "https://api.github.com/repos/${url#https://github.com/}/pulls");;
    *) said=$(send -o merge_request.create -o "merge_request.target=${to#origin/}" -o "merge_request.title=$title") || fail "Not published, and it is still in $copy: $said";;
  esac
  if [ "$copy" = "$main" ]; then git switch -q "${to#origin/}"; git reset -q --keep "$to"; fi # what was there is in the branch
  echo "Proposed: $1"
  printf '%s' "$said" | grep -oE 'https://[^" ]+/(merge_requests|pull)/[0-9]+' | head -1 || echo "It is in the branch $branch, but no request was opened: $said"
}

case ${1:-} in
  sync) sync;;
  .one) one "$2" "$3";;
  open)
    [ $# = 2 ] || usage
    inside "$2"; [ "$copy" = "$main" ] || fail "$2 is a copy already."
    timeout 300 git fetch -q origin; to=$(base)
    mkdir -p "$home/.copies"; copy=$(mktemp -d "$home/.copies/$(basename "$main")-XXXXXX")
    git worktree add -q --detach "$copy" "$to"; echo "$copy";;
  save|propose)
    [ $# = 3 ] && [ -n "$3" ] || usage
    inside "$2"; "$1" "$3";;
  *) usage;;
esac
