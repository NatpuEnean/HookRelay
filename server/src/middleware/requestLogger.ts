import morgan from 'morgan';

export const requestLogger = morgan(':method :status :response-time ms');