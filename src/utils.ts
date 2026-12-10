export function cancelEventBehavior(
	e: Pick<Event, 'preventDefault' | 'stopPropagation'>,
	options?: {preventDefault?: boolean; stopPropagation?: boolean}
) {
	if (options?.preventDefault) e.preventDefault()
	if (options?.stopPropagation) e.stopPropagation()
}

export interface EventOptions {
	preventDefault?: boolean
	stopPropagation?: boolean
}

const REGISTRY = Symbol.for('bndr-js')

/**
 * One value per page under `name`, however many copies of this library are
 * loaded: a bundler can end up with two (a dependency bundling its own, a
 * module replaced by hot reload), and two copies each listening to the
 * keyboard would each keep their own idea of which keys are held, and claim
 * keys from one another. What listens to a device is therefore made once and
 * kept on `globalThis`.
 */
export function singleton<T>(name: string, create: () => T): T {
	const global = globalThis as {[REGISTRY]?: Map<string, unknown>}
	const registry = (global[REGISTRY] ??= new Map<string, unknown>())
	if (!registry.has(name)) registry.set(name, create())
	return registry.get(name) as T
}
