export interface StreamInput {
  model: string
  messages: { role: 'user' | 'assistant'; content: string }[]
  signal: AbortSignal
}

export type StreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'usage'; promptTokens: number; completionTokens: number }

export interface AIProvider {
  models: { id: string; name: string }[]
  listModels?: () => Promise<AIProvider['models']>
  configured?: boolean
  defaultModel: string
  stream(input: StreamInput): AsyncIterable<StreamEvent>
}

export interface ProviderMetrics {
  start(): (errorCode?: string) => void
}

/** Only locally defined messages and codes may cross the provider boundary. */
export class AIError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'AIError'
  }
}

export function providerError(status: number) {
  switch (status) {
    case 402:
    case 429:
      return new AIError('PROVIDER_LIMIT', 429, 'OpenRouter has limited this request. Try another free model or wait and retry.')
    case 400:
    case 404:
    case 503:
      return new AIError('MODEL_UNAVAILABLE', 503, 'This model cannot serve the request. Try a different free model.')
    case 408:
    case 504:
      return new AIError('PROVIDER_TIMEOUT', 504, 'The model took too long to respond. Please try again.')
    case 401:
    case 403:
      return new AIError('PROVIDER_DENIED', 503, 'The AI provider denied access. Contact the administrator.')
    default:
      return new AIError('PROVIDER_ERROR', 502, 'The model could not finish its response. Please try again.')
  }
}
