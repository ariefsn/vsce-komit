# Komit in the terminal

`komit` writes commit messages and pull requests from any shell, with the settings, prompts and API keys of the Komit extension. No editor has to be open.

- [Install](#install)
- [Everyday use](#everyday-use)
- [Commands](#commands)
- [Options](#options)
- [Scripts](#scripts)
- [Who can commit what](#who-can-commit-what)
- [Repositories you do not know](#repositories-you-do-not-know)
- [Settings and files](#settings-and-files)
- [When something goes wrong](#when-something-goes-wrong)

## Install

Install the Komit extension and open the editor once. It puts the command at `~/.komit/bin/komit` (`komit.cmd` on Windows), and updates it together with the extension. It runs on the editor's own runtime, so you need no Node.js.

Then make it available as `komit`, with completion of commands, options and branches when you press Tab. Pick your shell, and open a new terminal afterwards. `komit completion` prints these steps too.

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
| `komit undo` | Takes the last commit back, leaves its changes staged and prints its message |
| `komit push` | Pushes the branch, and asks before publishing a new one. Never forces |
| `komit pr` | Prints a title and description for the commits of this branch |
| `komit pr create` | Shows them, pushes if needed, and creates the PR or MR. Needs [`gh`](https://cli.github.com) or [`glab`](https://docs.gitlab.com/cli/), logged in |
| `komit completion` | Says how to set up completion. `komit completion bash` and `komit completion zsh` print the script |
| `komit mcp` | Runs as an MCP server for AI agents. **Komit: Connect AI Agents** in the editor sets this up |

Add `--help` to any of them for its options and examples.

`--amend` and `komit undo` leave a commit alone that is already on a remote, because changing it would rewrite history that others may have.

## Options

| Option | For | What it does |
| --- | --- | --- |
| `--repo <path>` | all | Works in that repository instead of the current folder |
| `--json` | all but `push` | Prints the result as JSON |
| `--hint <text>` | `komit`, `message`, `commit` | Says what the change is for, when the diff does not |
| `-m`, `--message <text>` | `commit` | Uses this message instead of a generated one |
| `-a`, `--all` | `commit` | Stages changed and deleted files first. New files stay out, as with `git commit -a` |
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
| `undo` | `message` |
| `pr` | `repository`, `branch`, `base`, `title`, `body` |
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

`komit.agent.commit` and `komit.agent.createPr` change this for agents and scripts: `allow` skips the question and `never` always refuses. Amending, undoing, pushing and skipping hooks are only for you.

## Repositories you do not know

A terminal has no Workspace Trust, so Komit is careful with every repository there:

- From `.vscode/settings.json` it follows only the settings for message style, `komit.baseBranch` and `komit.excludeGlobs.additional`. Providers, prompts, agent permissions and everything else come from your own settings.
- `.komit.md` and other instruction files are shown to you before they are used for the first time, and again when they change.
- AI CLIs such as `claude` are not started inside the repository, so they do not pick up its configuration.

## Settings and files

Settings are the ones of the extension, shared through `~/.komit/config.json`. Change them in the Komit panel or in your editor. API keys come from the system keychain.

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
- **"Komit has no AI provider yet"**: add one in the Komit panel, under **Providers**.
- **"There is no API key for this provider"**: enter it in the panel, or set `KOMIT_API_KEY`.
- **"needs the user's yes"**: Komit was started without a terminal, or by an AI agent. See [who can commit what](#who-can-commit-what).
