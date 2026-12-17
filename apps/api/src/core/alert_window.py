"""Disjoint process-local samples. Never retain routes, sessions or event payloads."""
from collections import Counter, deque
from dataclasses import dataclass, field
from math import ceil, isfinite
from threading import Lock

VITALS = ("CLS", "FCP", "INP", "LCP", "TTFB")
MIN_SAMPLES = 5


@dataclass
class AlertWindow:
    requests: int = 0
    errors: int = 0
    durations: deque[float] = field(default_factory=lambda: deque(maxlen=200))
    counts: Counter[str] = field(default_factory=Counter)
    poor: Counter[str] = field(default_factory=Counter)

    def request(self, status: int, duration: float):
        self.requests += 1
        self.errors += int(status >= 500)
        self.durations.append(duration)

    def vital(self, metric: str, rating: str):
        if metric in VITALS and rating in ("good", "needs-improvement", "poor"):
            self.counts[metric] += 1
            self.poor[metric] += int(rating == "poor")

    def snapshots(self):
        samples = {}
        request = None
        if self.requests >= MIN_SAMPLES:
            values = sorted(self.durations)
            request = {
                "total_requests": self.requests,
                "error_requests": self.errors,
                "p95_duration_ms": round(values[ceil(len(values) * 0.95) - 1], 2),
            }
            samples["request_error_rate"] = self.requests
            samples["request_p95_latency_ms"] = len(values)
        vitals = {}
        for metric, count in self.counts.items():
            if count >= MIN_SAMPLES:
                vitals[metric] = {"count": count, "poor_count": self.poor[metric]}
                samples[f"web_vital_{metric}_poor_rate"] = count
        return request, {"web_vitals": vitals}, samples


class AlertCollector:
    def __init__(self):
        self._lock = Lock()
        self._window: AlertWindow | None = None

    def rotate(self, *, enabled=True):
        with self._lock:
            previous = self._window
            self._window = AlertWindow() if enabled else None
            return previous

    def request(self, status: int, duration: float):
        with self._lock:
            if self._window is not None and isfinite(duration) and duration >= 0:
                self._window.request(status, duration)

    def vital(self, metric: str, rating: str):
        with self._lock:
            if self._window is not None:
                self._window.vital(metric, rating)


alert_collector = AlertCollector()
