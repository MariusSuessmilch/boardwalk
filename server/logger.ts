import pino from 'pino'

const isProd = process.env.NODE_ENV === 'production'

export const logger = pino({
	level: process.env.LOG_LEVEL ?? 'info',
	redact: {
		paths: [
			'req.headers.authorization',
			'req.headers.cookie',
			'headers.authorization',
			'headers.cookie',
			'*.headers.authorization',
			'*.authorization',
			'*.apiKey',
			'*.key',
			'*.password',
			'*.token',
			'*.sessionToken',
			'*.inviteToken',
			'*.serverSecret',
		],
		remove: true,
	},
	transport: isProd
		? undefined
		: {
				target: 'pino-pretty',
				options: { colorize: true, translateTime: 'HH:MM:ss' },
			},
})
