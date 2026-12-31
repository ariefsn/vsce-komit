# Komit in the terminal

`komit` writes commit messages and pull requests from any shell, with the settings, prompts and API keys of the Komit extension. No editor has to be open.

- [Install](#install)
- [Everyday use](#everyday-use)
- [Commands](#commands)
- [Options](#options)
- [Split commits](#split-commits)
- [Branches, stashes and discarding](#branches-stashes-and-discarding)
- [History and tags](#history-and-tags)
- [Settings](#settings)
- [Providers](#providers)
- [Scripts](#scripts)
- [Who can commit what](#who-can-commit-what)
- [Repositories you do not know](#repositories-you-do-not-know)
- [Environment and files](#environment-and-files)
- [When something goes wrong](#when-something-goes-wrong)

## Install

Install the Komit extension and open the editor once. It puts the command at `~/.komit/bin/komit` (`komit.cmd` on Windows), and updates it together with the extension. It runs on the editor's own runtime, so you need no Node.js. If you remove that editor later, the command goes on with Node.js 18 or newer when you have it.

Then make it available as `komit`, with completion of commands, options and branches when you press Tab. Pick your shell, and open a new terminal afterwards. `komit completion` prints these steps too.

### From the editor

Run **Komit: Install 'komit' Command in PATH**. It shows the link it will create, in `~/.local/bin` or `/usr/local/bin`, and asks first. Run it again to remove the link. This gives you the command without completion; the steps below give you both.

### Oh My Zsh

```sh
ln -s ~/.komit/shell/zsh "${ZSH_CUSTOM:-$HOME/.oh-my-zsh/custom}/plugins/komit"
```

Add `komit` to the plugins in `~/.zshrc`:

```sh
plugins=(git komit)
```

### zsh

In `~/.zshrc`:

```sh
autoload -Uz compinit && compinit
source ~/.komit/shell/zsh/komit.plugin.zsh
```

Leave out the first line if your `~/.zshrc` already has it.

### bash

In `~/.bashrc`, or `~/.bash_profile` on macOS:

```sh
source ~/.komit/shell/bash/komit.bash
```

It works with bash 3.2, the one that comes with macOS, and newer.

### Windows and other shells

Add `%USERPROFILE%\.komit\bin` to your `PATH`. There is no completion for PowerShell or fish yet.

### Only the completion

If `komit` is on your `PATH` already, load just the script:

```sh
source <(komit completion zsh)
komit completion bash > ~/.local/share/bash-completion/completions/komit
```

A copy like the second one does not update itself.

## Everyday use

```console
$ git add src/cart
$ komit
Writing a message with Claude Code…

Commit on feat/discount-codes, 2 staged files:

feat(cart): show the discount in the summary

- Add a line with the code and the amount saved

  c  Commit
  e  Edit
  r  Regenerate
  n  Commit (No Hooks)
  q  Cancel
Choose [c/e/r/n/q] c
Committed 1f3a9c2 on feat/discount-codes
```

- **Edit** opens the editor Git is set to use (`GIT_EDITOR`, `core.editor`, `VISUAL` or `EDITOR`), then asks again.
- **Regenerate** asks for a genuinely different message.
- When nothing is staged, Komit offers to stage everything.
- When a hook stops the commit, you see what it said and get the message back to try again.
- **Ctrl+C** stops at any point, also while a message is being written. Nothing is committed.
- The first time, Komit tells you where your changes are sent and waits for you to agree, as in the editor.

## Commands

| Command | What it does |
| --- | --- |
| `komit` | Writes a message for the staged changes, then lets you commit, edit or regenerate it |
| `komit message` | Only prints the message |
| `komit commit` | Like `komit`, with options. With `-m` it commits right away, without asking a provider or you |
| `komit split` | Divides your changes into [several commits](#split-commits) |
| `komit undo` | Takes the last commit back, leaves its changes staged and prints its message |
| `komit push` | Pushes the branch, and asks before publishing a new one. Never forces |
| `komit pull`, `komit fetch` | Brings in what is new on the remote, or only looks |
| `komit switch` | Switches to a [branch](#branches-stashes-and-discarding), or creates one |
| `komit stash` | Puts changes away and [brings them back](#branches-stashes-and-discarding) |
| `komit discard` | Throws away changes that are not staged, after asking |
| `komit graph` | Shows the [history](#history-and-tags) with its branches |
| `komit tag` | Creates, shows, pushes and deletes [tags](#history-and-tags) |
| `komit pr` | Prints a title and description for the commits of this branch |
| `komit pr create` | Shows them, pushes if needed, and creates the PR or MR. Needs [`gh`](https://cli.github.com) or [`glab`](https://docs.gitlab.com/cli/), logged in |
| `komit config …` | Shows and changes [settings](#settings) |
| `komit provider …` | Shows, adds and changes [providers](#providers) |
| `komit completion` | Says how to set up completion. `komit completion bash` and `komit completion zsh` print the script |
| `komit mcp` | Runs as an MCP server for AI agents. **Komit: Connect AI Agents** in the editor sets this up |

Add `--help` to any of them for its options and examples.

`--amend` and `komit undo` leave a commit alone that is already on a remote, because changing it would rewrite history that others may have.

## Options

| Option | For | What it does |
| --- | --- | --- |
| `--repo <path>` | all that work on a repository | Works in that repository instead of the current folder |
| `--json` | all that print a result | Prints the result as JSON |
| `--hint <text>` | `komit`, `message`, `commit`, `split` | Says what the change is for, when the diff does not |
| `-m`, `--message <text>` | `commit`, `stash`, `tag` | Uses this message instead of a generated one. The name of a stash, or the message of a tag |
| `-a`, `--all` | `commit`, `stash drop`, `graph`, `tag push` | Stages changed and deleted files first. New files stay out, as with `git commit -a`. For the others: every stash, branch or tag |
| `-n`, `--limit <number>` | `graph` | How many commits to show |
| `--at <commit>` | `tag` | Tags this commit instead of the last one |
| `--remote` | `tag list`, `tag delete` | Asks the remote too, or deletes there |
| `-c`, `--create <name>` | `switch` | Creates this branch |
| `-u`, `--untracked` | `stash` | Includes new files |
| `--staged` | `stash` | Takes only what is staged |
| `--amend` | `commit` | Changes the last commit. Starts from its message |
| `--no-hooks`, `--no-verify` | `commit` | Skips every Git hook, `prepare-commit-msg` included |
| `--push` | `commit` | Pushes afterwards |
| `--base <branch>` | `pr`, `pr create` | Compares against this branch. Detected when left out |
| `--title <text>`, `--body <text>` | `pr create` | Replace what was generated. With both, no provider is asked |
| `--draft` | `pr create` | Opens it as a draft |
| `--id <draft>` | `commit`, `pr create` | Uses a draft that an editor window has made. For agents |
| `-h`, `--help` | all | Shows help |
| `-v`, `--version` | | Shows the version |

```sh
komit commit -a --hint "customers asked for a dark theme"
komit commit -m "fix: typo in the footer" --push
komit commit --amend
komit pr create --base develop --draft
```

## Split commits

`komit split` divides what is staged into several commits, each with its own message. When nothing is staged it takes all your changes, new files included. You see the whole division first:

```console
$ komit split
Dividing the changes…

2 commits for feat/discount-codes:

1. feat(cart): show the discount in the summary

   src/cart/summary.ts
   test/discount.test.ts

2. docs: explain how to run the shop

   README.md

Not in any commit:
   yarn.lock

  c  Commit All
  e  Edit
  s  Split Again
  n  Commit All (No Hooks)
  q  Cancel
```

- **Edit** opens everything as one text: change messages, move files between commits, or change the order.
- **A file goes in one commit as a whole.** Changes within a file are not divided.
- **Not in any commit** holds files the provider was not shown because of `komit.excludeGlobs`, such as `.env` and lock files, and any it overlooked. They stay uncommitted unless you move them with **Edit**.
- **What is staged stays safe.** When a commit fails, the ones before it are made, and the rest is as it was. Hooks run for every commit.
- `--hint` says how you want it divided. `--json` only prints the commits.

## Branches, stashes and discarding

| Command | What it does |
| --- | --- |
| `komit pull` | Brings in the commits of the remote branch, the way `pull.rebase` and `pull.ff` say. When both sides have commits and neither is set, it asks: merge or rebase |
| `komit fetch` | Tells how many commits are waiting, without changing your files |
| `komit switch` | Shows your branches to pick from |
| `komit switch <branch>` | Switches. `fix` also finds `origin/fix`, and `-` goes back to the branch before |
| `komit switch -c <name>` | Creates a branch at the current commit (`--create`). Your changes come along |
| `komit stash` | Stashes changed and deleted files. `-u` (`--untracked`) includes new ones, `--staged` takes only what is staged, `-m` gives it a name |
| `komit stash list` | Shows the stashes with their numbers |
| `komit stash show [<number>]` | Shows the files in one |
| `komit stash apply [<number>]` | Brings the changes back and keeps the stash |
| `komit stash pop [<number>]` | Brings them back and drops the stash. One that does not fit is kept |
| `komit stash drop [<number>]` | Throws one away, or all with `--all`, after asking |
| `komit discard [<path>…]` | Throws away changes that are not staged, in these files and folders or everywhere, after asking |

Without a number, the latest stash is used. Paths count from the current folder, or from `--repo`.

```sh
komit stash -u -m "cart work"
komit switch develop
komit pull
komit switch -
komit stash pop
```

- **Changes in the way of a switch** are never lost: Komit offers to stash them first, and to restore them on the other branch.
- **`komit discard` leaves new files alone**, because a terminal has no Trash to rely on. The panel does move them there.
- **Discarding and dropping can be undone**: Komit prints the `git` command that brings the changes back. Git keeps them for some weeks.
- **When a pull stops on conflicts**, Komit names the files and the `git` commands to go on or to go back. The Komit panel shows them under **Conflicts**.

## History and tags

| Command | What it does |
| --- | --- |
| `komit graph` | Shows the last 30 commits of this branch. `--all` shows every branch, `-n` (`--limit`) how many |
| `komit tag` or `komit tag list` | Shows your tags. `komit tag list --remote` also asks the remote which ones it has |
| `komit tag <name>` | Creates a tag at the last commit, or at another one with `--at`. `-m` gives it a message, which also keeps who made it and when |
| `komit tag push <name>` | Pushes one tag, or all that the remote does not have with `--all` |
| `komit tag delete <name>` | Deletes the tag here. With `--remote`, deletes it there instead |

```sh
komit graph --all -n 100
komit tag v1.2.0 -m "Dark theme"
komit tag push v1.2.0
```

- **An arrow (`↑`) in the graph** marks commits that no remote has yet.
- **Pushing and deleting always ask first.** A tag that the remote has for another commit is never replaced.
- **Before a push, Komit warns you** when the repository has workflows that a tag may start, such as a release.
- **Deleting a tag here** prints the command that brings it back. Deleting one on the remote cannot be undone there, but your own copy stays.

## Settings

| Command | What it does |
| --- | --- |
| `komit config list` | Shows every setting. A star marks what you changed |
| `komit config get <setting>` | Prints one, a list with one item per line |
| `komit config set <setting> <value>…` | Changes one, with the same checks as the panel |
| `komit config unset <setting>` | Goes back to the default |

```sh
komit config set language Indonesian
komit config set limits.bodyBullets 2-4
komit config set conventionalCommits false
komit config set excludeGlobs.additional '**/*.svg' '**/fixtures/**'
komit config set prompt - < my-prompt.md
```

These are your settings for all projects, the ones under **All my projects** in the panel. Names work with and without `komit.` in front. A list replaces what was there. `-` reads the value from stdin. An open editor follows a change right away.

## Providers

| Command | What it does |
| --- | --- |
| `komit provider list` | Shows your providers. A star marks the active one. `--ids` prints only the ids |
| `komit provider add [<kind>]` | Adds one and makes it active. Without a kind, it shows a list to pick from |
| `komit provider edit <provider>` | Changes it, with the options below |
| `komit provider use <provider>` | Makes it the active one. With `--for commit` or `--for pr`, only for that |
| `komit provider use --for pr` | Lets pull requests follow the active provider again. The same goes for `commit` |
| `komit provider key <provider>` | Sets its API key. `--remove` removes the key |
| `komit provider remove <provider>` | Removes it and its key, after asking |

| Option | For | What it sets |
| --- | --- | --- |
| `--name <text>` | `add`, `edit` | The name you see |
| `--url <text>` | `add`, `edit` | The base URL of the API |
| `--model <text>` | `add`, `edit` | The model |
| `--max-tokens <number>` | `edit` | The output token budget |
| `--reasoning-effort <effort>` | `edit` | `low`, `medium` or `high`, for OpenAI-compatible APIs |
| `--extra-body <text>` | `edit` | More fields to send along, such as `'{"thinking": {"type": "disabled"}}'` to turn reasoning off on GLM. `''` removes them |
| `--message-chars <number>` | `edit` | The most characters in a commit message. `0` is no limit |

```sh
komit provider add                 # pick from a list
komit provider add claude-cli      # uses the login of the claude command
komit provider add --name Gateway --url https://example.com/v1
komit provider edit openai --model gpt-5-mini --max-tokens 2048
komit provider edit openai --max-tokens ""     # back to the default
pass show openai | komit provider key openai
```

An API key is never an argument, because other programs on your computer can read those, and your shell keeps a history. You type it where it is not shown, or pipe it in. It goes to the system keychain, where the editors find it too.

Changing settings, providers and keys is only for you: AI agents and scripts without a terminal can read settings, but not change them. To set up a server, write `~/.komit/config.json` yourself and set `KOMIT_API_KEY`.

## Scripts

Only the result goes to stdout. Questions, progress and errors go to stderr, so this works:

```sh
komit message | pbcopy
komit pr --json | jq -r .title
```

| JSON of | Fields |
| --- | --- |
| `message` | `repository`, `branch`, `message` |
| `commit` | the same and `commit`, the full hash |
| `split` | `repository`, `branch`, `commits` with `message` and `files`, `leftOut` |
| `undo` | `message` |
| `pr` | `repository`, `branch`, `base`, `title`, `body` |
| `stash list` | a list of `number`, `name`, `branch`, `date`, `commit` |
| `stash show` | `name`, `branch`, `commit`, and `files` with `path` and `status` |
| `graph` | a list of `commit`, `parents`, `author`, `date`, `subject`, `refs`, `pushed` |
| `tag list` | a list of `name`, `commit`, `message`, `date`, and with `--remote` also `remote` (`same`, `missing`, `different` or `only`) |
| `config list`, `config get` | the settings by name, or the value |
| `provider list` | a list of `id`, `label`, `type`, `model`, `active`, `only`, `key` (`set` or `not set`, never the key) |
| `pr create` | `url`, `title`, `base`, `branch`, and `body` in a terminal. Only `url` when there already is one |

When an editor window has the repository open, it does the work for a script or agent, and the result has a `draftId` as well.

| Exit code | Meaning |
| --- | --- |
| `0` | Done |
| `1` | Something went wrong, or you answered no |
| `130` | Stopped with Ctrl+C |

## Who can commit what

| Komit is run | Writing text | Committing, or creating a PR |
| --- | --- | --- |
| By you, in a terminal | Yes | Asks you there |
| By an agent or script, with the repository open in an editor | Yes | Asks you in the editor |
| By an agent over MCP, without an editor | Yes | Asks you through the agent, if it supports that. Refused otherwise |
| By an agent or script in a shell, without an editor | Yes | Refused |

`komit.agent.commit` and `komit.agent.createPr` change this for agents and scripts: `allow` skips the question and `never` always refuses. An agent can use `komit_split` over MCP too; you then agree to all of its commits in one question.

Everything else that changes something is only for you: amending, undoing, skipping hooks, pushing, pulling, switching, stashing, discarding, tags, and settings. Agents can read the history, the stashes and the tags.

## Repositories you do not know

A terminal has no Workspace Trust, so Komit is careful with every repository there:

- From `.vscode/settings.json` it follows only the settings for message style, `komit.baseBranch` and `komit.excludeGlobs.additional`. Providers, prompts, agent permissions and everything else come from your own settings.
- `.komit.md` and other instruction files are shown to you before they are used for the first time, and again when they change.
- AI CLIs such as `claude` are not started inside the repository, so they do not pick up its configuration.

## Environment and files

Settings are shared with your editors through `~/.komit/config.json`, API keys through the system keychain.

| Variable | What it does |
| --- | --- |
| `KOMIT_API_KEY` | Used instead of the key in the keychain, on a server for example. Not passed on to hooks or AI CLIs |
| `KOMIT_DEBUG=1` | Prints details of errors, and what was trimmed from a message |

| In `~/.komit` | What it is |
| --- | --- |
| `bin/komit`, `agent.js` | The command |
| `shell/` | Completion and plugins for bash and zsh |
| `config.json` | Your settings |
| `state.json` | What you agreed to in the terminal: where changes may be sent, and which instruction files to use |
| `run/` | How the command finds open editor windows |

## When something goes wrong

- **`komit: command not found`**: open a new terminal, and check that `~/.komit/bin/komit --version` works. If that file is missing, open the editor once.
- **Tab completes nothing in zsh**: run `rm -f ~/.zcompdump*` and open a new terminal.
- **"Komit has no AI provider yet"**: run `komit provider add`, or add one in the Komit panel, under **Providers**.
- **"There is no API key for this provider"**: run `komit provider key <provider>`, or set `KOMIT_API_KEY`.
- **"needs the user's yes"**: Komit was started without a terminal, or by an AI agent. See [who can commit what](#who-can-commit-what).
