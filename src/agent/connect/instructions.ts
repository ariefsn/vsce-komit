export function agentInstructions(command: string): string {
	return `## Commits and pull requests

Use Komit for commit messages and pull requests, only when I ask for one:

1. Stage the files for this commit with \`git add\`.
2. Run \`${command} message\`, show me the message, and note the draft id.
3. Run \`${command} commit --id <draft id>\`. I confirm in my editor. If I decline, do not commit another way.

Without a draft id, no editor has the repository open and I cannot confirm there. Give me the text, and let me run \`${command}\` myself.

For a pull request, run \`${command} pr\`, show me the text, then \`${command} pr create --id <draft id>\`.
`;
}
