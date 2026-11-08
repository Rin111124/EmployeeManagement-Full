/**
 * Metrics collector for Chatbot requests and operational monitoring
 */

class ChatbotMetricsService {
    constructor() {
        this.reset();
    }

    reset() {
        this.totalRequests = 0;
        this.successRequests = 0;
        this.errorRequests = 0;
        this.fallbackCount = 0;
        this.providerCounts = {};
        this.intentCounts = {};
        this.recentLatencies = []; // keep last 100 request total latencies
    }

    recordRequest({ intent = 'unknown', provider = 'database', timings = {}, isError = false, isFallback = false }) {
        this.totalRequests += 1;
        if (isError) {
            this.errorRequests += 1;
        } else {
            this.successRequests += 1;
        }

        if (isFallback) {
            this.fallbackCount += 1;
        }

        const providerKey = String(provider || 'unknown');
        this.providerCounts[providerKey] = (this.providerCounts[providerKey] || 0) + 1;

        const intentKey = String(intent || 'unknown');
        this.intentCounts[intentKey] = (this.intentCounts[intentKey] || 0) + 1;

        const totalMs = Number(timings.total_ms || 0);
        if (totalMs > 0) {
            this.recentLatencies.push(totalMs);
            if (this.recentLatencies.length > 100) {
                this.recentLatencies.shift();
            }
        }
    }

    getMetrics() {
        const errorRate = this.totalRequests > 0
            ? Number(((this.errorRequests / this.totalRequests) * 100).toFixed(2))
            : 0;

        const fallbackRate = this.totalRequests > 0
            ? Number(((this.fallbackCount / this.totalRequests) * 100).toFixed(2))
            : 0;

        let avgLatencyMs = 0;
        let p95LatencyMs = 0;
        let minLatencyMs = 0;
        let maxLatencyMs = 0;

        if (this.recentLatencies.length > 0) {
            const sorted = [...this.recentLatencies].sort((a, b) => a - b);
            const sum = sorted.reduce((acc, v) => acc + v, 0);
            avgLatencyMs = Number((sum / sorted.length).toFixed(1));
            minLatencyMs = sorted[0];
            maxLatencyMs = sorted[sorted.length - 1];
            const p95Index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
            p95LatencyMs = sorted[p95Index];
        }

        return {
            total_requests: this.totalRequests,
            success_requests: this.successRequests,
            error_requests: this.errorRequests,
            error_rate_pct: errorRate,
            fallback_count: this.fallbackCount,
            fallback_rate_pct: fallbackRate,
            providers: { ...this.providerCounts },
            intents: { ...this.intentCounts },
            latency: {
                avg_ms: avgLatencyMs,
                p95_ms: p95LatencyMs,
                min_ms: minLatencyMs,
                max_ms: maxLatencyMs,
                sample_count: this.recentLatencies.length,
            },
        };
    }
}

module.exports = new ChatbotMetricsService();

