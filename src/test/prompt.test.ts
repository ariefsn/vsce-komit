import * as assert from 'assert';
import { buildStyleRules, DEFAULT_COMMIT_TYPES, LENGTH_RULE, type StyleOptions } from '../generate/prompt/default';
import { buildPrPrompt } from '../generate/prompt/pr';

const LIMITS = { bodyBullets: [2, 4], prSummaryBullets: [1, 3], prChangesBullets: [2, 5], bulletChars: 120, subjectChars: 72 };

function options(overrides: Partial<StyleOptions> = {}): StyleOptions {
	return {
		conventionalCommits: true,
		commitTypes: DEFAULT_COMMIT_TYPES,
		bodyStyle: 'bullets',
		scopeSource: 'auto',
		limits: LIMITS,
		...overrides,
	};
}

suite('prompt', () => {
	test('tells the model not to count characters', () => {
		assert.ok(buildStyleRules(options()).includes(LENGTH_RULE));
		assert.ok(buildStyleRules(options({ conventionalCommits: false, bodyStyle: 'none' })).includes(LENGTH_RULE));
		assert.ok(buildPrPrompt(LIMITS).includes(LENGTH_RULE));
	});

	test('says a message over the budget is trimmed', () => {
		assert.ok(buildStyleRules(options({ messageBudget: 300 })).includes('trimmed automatically'));
	});
});
