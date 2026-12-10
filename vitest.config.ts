import {defineConfig} from 'vitest/config'

// The tests bring their own page (`test/dom.ts`): a window, a document and
// devices that are only what the sources listen to, so no DOM is needed.
export default defineConfig({
	test: {
		environment: 'node',
		include: ['test/**/*.test.ts'],
		// linearly's ESM imports its modules without extensions, which Node alone does not resolve.
		server: {deps: {inline: ['linearly']}},
	},
})
