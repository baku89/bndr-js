import {defineConfig} from 'vitest/config'

// The tests bring their own page (`test/dom.ts`): a window, a document and
// devices that are only what the sources listen to, so no DOM is needed.
export default defineConfig({
	test: {
		environment: 'node',
		include: ['test/**/*.test.ts'],
	},
})
