/**
 * Ambient type declarations for test helpers and miniprogram-simulate.
 *
 * miniprogram-simulate does not ship official TypeScript declarations, so we
 * define the minimal surface our tests rely on. This is not exhaustive; extend
 * as needed when adding new simulate APIs.
 */

declare module 'miniprogram-simulate' {
  export interface RenderResult {
    /** Root DOM node of the rendered component */
    dom: {
      textContent?: string
      [key: string]: unknown
    }
    /** Component instance (for calling methods) */
    instance: Record<string, unknown>
    /** Query the rendered tree for a selector */
    querySelector(selector: string): RenderResult | null
    querySelectorAll(selector: string): RenderResult[]
    /** Dispatch a native event (e.g. 'tap', 'input') */
    dispatchEvent(eventName: string, eventData?: unknown): void
    /** Listen to a custom event emitted by the component (via triggerEvent) */
    addEventListener(eventName: string, handler: (event: { detail: unknown }) => void): void
    /** Trigger a lifecycle method */
    triggerLifeTime(name: string, ...args: unknown[]): void
    /** Clean up the rendered component */
    detach(): void
  }

  export interface Simulate {
    /** Load a component/page definition from a path and return an id */
    load(path: string, id?: string): string
    /** Render a loaded component with properties */
    render(id: string, props?: Record<string, unknown>): RenderResult
  }

  const simulate: Simulate
  export default simulate
}
