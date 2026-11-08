const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const env = require('../config/env');
const chatbotService = require('../services/chatbot.service');
const chatbotMetrics = require('../services/chatbotMetrics.service');
const chatbotActionService = require('../services/chatbotAction.service');

const MAX_QUESTION_LENGTH = 1000;
const MAX_HISTORY_ITEMS = 6;
const MAX_HISTORY_ITEM_LENGTH = 1000;
const MAX_TOTAL_INPUT_LENGTH = 4000;

const ask = asyncHandler(async (req, res) => {
    const question = String(req.body?.question || '').trim();
    if (!question) {
        throw new AppError('question is required', 400);
    }

    if (question.length > MAX_QUESTION_LENGTH) {
        throw new AppError(`Câu hỏi không được vượt quá ${MAX_QUESTION_LENGTH} ký tự`, 400);
    }

    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const history = rawHistory
        .filter((h) => h && typeof h === 'object' && ['user', 'assistant'].includes(h.role) && typeof h.content === 'string')
        .slice(-MAX_HISTORY_ITEMS)
        .map((h) => ({
            role: h.role,
            content: h.content.trim().slice(0, MAX_HISTORY_ITEM_LENGTH),
        }));

    const historyTotalLength = history.reduce((sum, h) => sum + h.content.length, 0);
    const totalInputLength = question.length + historyTotalLength;

    if (totalInputLength > MAX_TOTAL_INPUT_LENGTH) {
        throw new AppError(`Tổng độ dài câu hỏi và lịch sử hội thoại vượt quá giới hạn cho phép (tối đa ${MAX_TOTAL_INPUT_LENGTH} ký tự)`, 400);
    }

    try {
        const result = await chatbotService.answerQuestion(question, req.user, { history });

        chatbotMetrics.recordRequest({
            intent: result.intent,
            provider: result.provider,
            timings: result.timings,
            isError: false,
            isFallback: result.provider === 'fallback',
        });

        res.status(200).json({
            success: true,
            data: result,
        });
    } catch (error) {
        chatbotMetrics.recordRequest({
            intent: 'error',
            provider: 'error',
            isError: true,
            isFallback: false,
        });
        throw error;
    }
});

const stream = asyncHandler(async (req, res) => {
    const question = String(req.body?.question || '').trim();
    if (!question) {
        throw new AppError('question is required', 400);
    }

    if (question.length > MAX_QUESTION_LENGTH) {
        throw new AppError(`Câu hỏi không được vượt quá ${MAX_QUESTION_LENGTH} ký tự`, 400);
    }

    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const history = rawHistory
        .filter((h) => h && typeof h === 'object' && ['user', 'assistant'].includes(h.role) && typeof h.content === 'string')
        .slice(-MAX_HISTORY_ITEMS)
        .map((h) => ({
            role: h.role,
            content: h.content.trim().slice(0, MAX_HISTORY_ITEM_LENGTH),
        }));

    const historyTotalLength = history.reduce((sum, h) => sum + h.content.length, 0);
    const totalInputLength = question.length + historyTotalLength;

    if (totalInputLength > MAX_TOTAL_INPUT_LENGTH) {
        throw new AppError(`Tổng độ dài câu hỏi và lịch sử hội thoại vượt quá giới hạn cho phép (tối đa ${MAX_TOTAL_INPUT_LENGTH} ký tự)`, 400);
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
    }

    let isAborted = false;
    req.on('close', () => {
        isAborted = true;
    });

    try {
        await chatbotService.streamAnswerQuestion(question, req.user, {
            history,
            abortCheck: () => isAborted,
            onMetadata: (metadata) => {
                if (isAborted) return;
                res.write(`event: metadata\ndata: ${JSON.stringify(metadata)}\n\n`);
            },
            onToken: (token) => {
                if (isAborted) return;
                res.write(`event: token\ndata: ${JSON.stringify({ text: token })}\n\n`);
            },
            onDone: (result) => {
                if (isAborted) return;
                chatbotMetrics.recordRequest({
                    intent: result.intent,
                    provider: result.provider,
                    timings: result.timings,
                    isError: false,
                    isFallback: result.provider === 'fallback' || result.provider?.startsWith('offline'),
                });
                res.write(`event: done\ndata: ${JSON.stringify(result)}\n\n`);
                res.end();
            },
            onError: (err) => {
                if (isAborted) return;
                chatbotMetrics.recordRequest({
                    intent: 'error',
                    provider: 'error',
                    isError: true,
                    isFallback: false,
                });
                res.write(`event: error\ndata: ${JSON.stringify({ message: err.message || 'Lỗi streaming' })}\n\n`);
                res.end();
            },
        });
    } catch (error) {
        if (!res.headersSent) {
            throw error;
        } else {
            res.write(`event: error\ndata: ${JSON.stringify({ message: error.message })}\n\n`);
            res.end();
        }
    }
});

const getStatus = asyncHandler(async (req, res) => {
    const statusData = await chatbotService.getOperationalStatus(req.user);
    res.status(200).json({
        success: true,
        data: statusData,
    });
});

const getMetrics = asyncHandler(async (req, res) => {
    const metrics = chatbotMetrics.getMetrics();
    res.status(200).json({
        success: true,
        data: metrics,
    });
});

const confirmAction = asyncHandler(async (req, res) => {
    const confirmationToken = req.body?.confirmation_token;
    if (!confirmationToken) {
        throw new AppError('confirmation_token is required', 400);
    }
    const result = await chatbotActionService.executeConfirmedAction(confirmationToken, req.user, req);
    res.status(200).json({
        success: true,
        message: result.message,
        data: result,
    });
});

module.exports = {
    ask,
    stream,
    getStatus,
    getMetrics,
    confirmAction,
};
