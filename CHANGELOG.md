# Change Log

## [1.1.0]

- **Search the history** in the Graph tab by message, author or SHA. It looks through every commit, not only the ones that are loaded
- **Only the history scrolls** in the Graph tab, so its title, search and branch choice stay in sight. Older commits load by themselves as you get near the end
- **An open commit is easier to read**: its title shows once and in full, and the message, details and files are in a card. The files are a tree or a flat list, like in the Commit tab. A long message is cut off after a few lines, with **Show more**
- **File icons** in every list of files, from the icon theme of your editor. They change along with it. The letter for what happened to a file is now at the end of its row, as in Source Control
- **A notification when a commit or push worked**, so you can go on elsewhere in the meantime. After a push it has a button to create the PR or MR. With several repositories open, it says which one it is about, and so do errors
- **The number of changed files** on the Komit icon
- **Split Commits** is easier to go over: each commit folds to its title and number of files, and the files can show as a tree. It is turned off as long as there is no provider. After the last commit you can push right from the notification
- **Staged** only shows when something is staged, as in Source Control
- **Raise Max Tokens** in the error of a model that ran out of tokens, with a number that should do already filled in
- **Extra body** for a provider sends more fields to its API, such as the one that turns reasoning off. Set it in the Providers tab or with `komit provider edit --extra-body`
- Changed: `komit.limits.messageChars` in a **workspace** now wins over the message length of the provider, so each repository can have its own. In your user settings, the provider's still wins

## [1.0.0]

- Add the **Komit panel**, a tab in the right-hand side bar next to Claude Code and Codex. Stage files, generate, edit and commit without leaving it, and reach every other Komit feature from its PR, Graph, Providers and Settings tabs. It needs VS Code 1.106; older versions show it in the activity bar
- Changed files are shown as a **tree** you can collapse, one folder or all at once, with staging per folder, or as a flat list. Switch in the panel or with `komit.panel.fileView`
- Add support for **any AI agent**. Claude Code, Codex, Gemini CLI, Cursor and anything else that speaks MCP or can run a command can write commit messages, divide changes into commits, commit, and write and create pull requests through Komit. Set it up with **Komit: Connect AI Agents**
- Every commit or pull request an agent asks for is **shown in the editor for you to confirm**, with the exact text. Change this with `komit.agent.commit` and `komit.agent.createPr` (`ask`, `allow` or `never`). Komit refuses if the staged changes are no longer the ones the message was written for
- **Create the PR or MR** from the PR tab, using `gh` for GitHub and `glab` for GitLab. The branch is pushed first if needed, after the same confirmation. Without either tool you can still generate a description and copy its title and body
- Edit every provider field in the **Providers** tab: name, base URL, API key, model, max tokens, reasoning effort and message length. A key typed there goes straight to the system keychain and is never shown again
- **Push, pull, fetch and branches** in the panel, with the number of commits waiting on each side. Switch to a branch or create one, with a name taken from your changes if you like. Nothing is ever force-pushed, and changes that are in the way go into a stash
- **Discard, stashes and conflicts** in the panel. Discarding asks first and can be undone, a stash is only dropped once its changes are safely back, and a merge or rebase that stops on conflicts can be resolved, continued or aborted there
- **Amend, undo and commit without hooks**, from the arrow next to **Commit** and the Command Palette. Amend and undo leave commits alone that are already on a remote. When a hook stops a commit, Komit offers to go on without it
- **Split Commits** divides your changes into several commits, each with its own files and message. Go over them in the panel, with `komit split`, or let an AI agent use `komit_split`. What is staged stays safe when a commit fails
- **Graph tab** with the history of all branches or just yours. Click a commit for its message and files, and a file for what changed in it. Commits that are not pushed yet are marked
- **Tags** in the Graph tab: create them at any commit, with a message Komit can write from the commits since the last one, and push or delete them here or on the remote. Pushing asks first, never replaces a tag, and warns when it may start a release. In the terminal: `komit graph` and `komit tag`
- **Use Komit in the terminal**, with no editor open. `komit` writes a message and commits it after you agree, and there are commands to amend, undo, push, pull, switch branches, stash, discard and create a PR. It uses the settings and API keys of your editors. AI agents can write messages without an editor too, and commit once you confirm through the agent
- **Settings, providers and API keys from the terminal**, with `komit config` and `komit provider`. Open editors follow along. **Komit: Install 'komit' Command in PATH** makes the command work everywhere
- **Completion with Tab** for that command in bash, zsh and Oh My Zsh: commands, options and branches. See the [command line guide](https://github.com/ariefsn/vsce-komit/blob/main/CLI.md)
- **A provider per task**: one for commit messages and one for pull requests, if you want them to differ
- **Settings are shared between editors** on the same machine, through `~/.komit/config.json`. Change one anywhere and the others follow. An editor that already has different settings asks which to keep, and backs up the rest
- **API keys moved to the system keychain**, so you enter each one once for all editors. Existing keys are copied, checked, and then removed from the editor's own storage. Version 0.8.0 cannot read them there
- The privacy notice now also appears before the first pull request description, not only before the first commit message
- A **refresh button** at the top of the panel. The panel also says what is wrong instead of staying empty, for example when the window has to be reloaded after an update
- Fix generating with only `komit.excludeGlobs.additional` set, which failed with "not iterable"
- Existing commands and settings work as before
- Not tested directly yet: Windows, Linux, Gemini CLI, agents confirming a commit without an editor, and pull requests, merge requests and tags from the terminal on a live server

## [0.8.0]

- Add **reasoning effort per provider** for OpenAI-compatible APIs. Set it in **Manage Providers → Change reasoning effort…**, or as `reasoningEffort` (`low`, `medium` or `high`) on a profile. It is sent as `reasoning_effort` only when set, so APIs that reject unknown fields keep working. Setting it to low stops reasoning models using their whole token budget before they answer
- The commit and pull request prompts now tell the model that length limits are rough guides and not to count characters. Reasoning models were spending thousands of tokens counting letters in the subject line
- When a model runs out of tokens before answering, the error now also suggests lowering reasoning effort, and a rejected request suggests clearing it if it is set

## [0.7.0]

- Error notifications now have a **Show Details** button. It opens the new **Komit** output panel with the request line, provider, model, max tokens, HTTP status and the raw response body, so an error such as "returned an empty response" can be traced to its cause. The API key, headers and prompt are never written there
- CLI provider errors show the command, exit code, stderr and stdout the same way
- Every error is also logged to the **Komit** output panel, so earlier ones can still be read after the notification is gone
- When a model uses its whole output budget before answering, which reasoning models do, the error now says so instead of reporting an empty response
- Add **max tokens per provider**. Set it in **Manage Providers → Change max tokens…**, or as `maxTokens` on a profile. Providers without one use the new `komit.maxOutputTokens` setting, which defaults to 512 as before
- Add a **commit message length limit**: `komit.limits.messageChars`, or **Manage Providers → Change message length…** for one provider. It covers the whole message, signature trailers included. The model is told the limit, and if it still writes more, body lines are dropped from the bottom and then the subject is cut at a word. The default is 0, no limit, as before
- The provider's value wins over the setting, and the setting can differ per workspace or folder. A provider's message length of 0 means no limit even where the workspace sets one
- In **Manage Providers**, leave max tokens or message length empty to remove the provider's own value and fall back to the setting again
- In **Configure**, leave a number setting empty to reset it to its default

## [0.6.0]

- Add **Komit: Manage Providers**. Pick a provider, then rename it, change its API key, base URL or model, make it active, or delete it. Until now a wrong or rotated key could only be fixed by hand, because setup skips the key prompt once a key is stored
- Renaming changes only the display name. The provider keeps its id, so its stored API key and active status carry over
- Deleting a provider also removes its API key from the OS keychain. If it was the active provider, the next generation starts setup again
- Leave the API key blank to remove the stored one, for a local server that no longer needs it
- Reach the same screen from **Select Provider → Manage providers…** and from **Configure**
- Changing the model no longer moves the provider to the bottom of the list
- Stop offering the checked-out branch as the PR base. The last-used base is remembered per repository, so after targeting a branch once, switching to that branch suggested it as its own base and pressing Enter failed with "no commits". The branch and its `origin/` copy are now left out of the list and never pre-selected
- Remember a base only after it produced a description. It used to be saved as soon as it was picked, so one mistaken pick that failed was suggested again on every later run
- Drop the stray `origin` entry from the base branch list. It was `origin/HEAD`, which newer Git abbreviates to the remote name, so the `/HEAD` filter missed it

## [0.5.1]

- Strip the trailers and credits a model signs its own work with — `Co-authored-by:`, `Signed-off-by:`, and the "Generated with" line the CLI providers append out of habit. `komit.signature` is the only source of trailers, and it is applied after generation so a configured one still lands
- Keep those footers out of the PR prompt as well. The branch's commits are shown to the model as the style to imitate, and they were being sent with whatever attribution they already carried, so the model copied it into the description

## [0.5.0]

- Ask which repository to describe when a workspace holds more than one, instead of silently taking the first. VS Code does not let an extension read which Source Control section has focus, so the picker is the only honest answer for a Command Palette invocation
- Add **Generate PR Description** and **Regenerate Commit Message** to each repository's `⋯` menu in the Source Control view. Launched from there they never ask, because the repository is unambiguous
- Name the repository in the progress notification and in the "copied to the clipboard" message when more than one is open. `Generating PR description against origin/main…` never said which repo it meant
- Confirm the base branch on every PR, with the detected one already selected: Enter accepts it, typing targets `develop` or a release branch instead. It was previously fixed to `origin/HEAD` unless you edited a setting and remembered to change it back
- Remember the base per repository, so the second PR from the same repository is still one keystroke
- Check `komit.baseBranch` against each repository before applying it. It is one setting shared by the whole workspace, so a workspace where one repository targets `main` and another targets `dev` could not be served at all; it is now ignored where that branch does not exist and the repository falls back to its own default
- List remote branches when picking a base. Only local branches were listed, so the picker could not offer `origin/main` — the very branch usually wanted

## [0.4.3]

- Drop the trailing commentary and the second, "corrected" message that models sometimes append after the real one
- Raise the default `komit.limits.bulletChars` to 120, so a bullet naming a file or a symbol no longer collides with the one-line rule

## [0.4.2]

- Stop commit bodies coming back with bullets broken across lines. The character limit now reads as a length target rather than a hint to hard-wrap, and any wrapped line the model still sends is folded back
- Leave headings, list markers, git trailers and fenced code blocks alone when folding

## [0.4.1]

- Add Marketplace and Open VSX badges to the README
- Point the repository and issue links at `vsce-komit`, the repo's current name

## [0.4.0]

- Rename the extension to Komit, published as `ariefsn.komit`. The old name was already taken on the Marketplace
- Move every setting and command to the `komit.` prefix, which also stops the settings clashing with the other extension named aicommit
- Read repository prompts from `.komit.md` and `.komit-pr.md`
- Ask for API keys once more, since the keychain entries moved with the prefix

## [0.3.1]

- Use a codicon for the toolbar button, which fixes it sometimes rendering blank
- Make bullet counts and line lengths configurable under `komit.limits`
- Say "provider" everywhere instead of mixing it with "backend"

## [0.3.0]

- Generate a PR title and description for the whole branch, opened in an editor and copied to the clipboard
- Fill in `.github/pull_request_template.md` when the repository has one
- Add `Komit: Regenerate Commit Message` for a different take

## [0.2.1]

- Show the active provider inline in the picker instead of on a second line

## [0.2.0]

- Use the ticket key from the branch name as the scope, e.g. `feat(PAP-51):`
- Exclude `.env`, private keys and other secret files by default, while still sending `.env.example`
- Add `Komit: Configure`, putting every setting in one place at user or workspace scope
- Make the privacy notice configurable: once, always, or never
- Drop trailers whose variables resolve to nothing, instead of committing a bare `Refs:`

## [0.1.2]

- Conventional Commits prefix and a bullet body by default, both configurable
- Add `Komit: Edit Prompt` and `Komit: Edit Signature`
- Support git trailers such as `Co-authored-by`, appended exactly

## [0.1.1]

- Fix the button never enabling, and generate real messages from staged changes
- Add provider setup, model selection and API key storage

## [0.0.3]

- Custom toolbar icon, so the button is distinguishable from other AI extensions

## [0.0.2]

- Move the button to the Source Control title toolbar and the Commit dropdown
- Work in untrusted workspaces with reduced capability

## [0.0.1]

- Initial scaffold
