"use client";

import {
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AreaChart,
  Bell,
  Bookmark,
  Building2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Cpu,
  Heart,
  Home,
  Search,
  Settings,
  ArrowDown,
  ArrowUp,
  Sparkle,
  Sprout,
  Star,
  X,
} from "lucide-react";
import { HOLDINGS, formatKRW, formatMarketCapEok, type Stock } from "@/lib/stocks";
import type { NewsArticle } from "@/lib/naver-news";
import { UserMenu } from "@/components/user-menu";
import { ErrorBoundary } from "@/components/error-boundary";
import { useStockNews } from "@/lib/use-stock-news";
import { useInvestorTrend } from "@/lib/use-investor-trend";
import { useFinancials } from "@/lib/use-financials";
import {
  aggregateInvestorTrend,
  formatNetAmountEok,
  INVESTOR_TREND_PERIODS,
  type InvestorTrendPeriod,
  type InvestorTrendPoint,
} from "@/lib/investor-trend";
import { useDailyBars } from "@/lib/use-daily-bars";
import { computeMacdSeries, isMacdReboundSignal, type MacdPoint } from "@/lib/indicators";
import type { DailyBar } from "@/lib/kis";
import {
  useIsWatched,
  useWatchlistCount,
  useWatchlistHeart,
  useWatchlistQuery,
  WATCHLIST_QUERY_KEY,
  type WatchlistItem,
} from "@/lib/use-watchlist";
import { useSession } from "@/lib/use-session";
import {
  Allocation,
  EmptyState,
  MetricCard,
  SectionTitle,
  TopBar,
  type IconComponent,
} from "@/components/ui-primitives";
import {
  SCREENER_RULE_LABELS,
  getRecommendation,
  passesScreener,
  screenerChecks,
  screenerScore,
} from "@/lib/screener";
import {
  SCREENER_PASS_THRESHOLD,
  SCREENER_TOTAL_RULES,
} from "@/lib/screener-config";
import {
  useLiveStock,
  useLiveStocks,
  useMergedStocksWithLive,
  useSectorAvgPbr,
  useSectorAvgPer,
} from "@/lib/live-stock";
import { usePagedStocks } from "@/lib/use-paged-stocks";
import {
  RESPONSIVE_TEXT,
  UNIVERSE_SORT_FIELDS,
  WATCHLIST_LIMIT,
  type SortDirection,
  type SortField,
} from "@/lib/constants";
import { useAdvisorStore } from "@/stores/use-advisor-store";
import { StatusPill, WsStatusPill } from "@/components/status-pill";
import { RefreshUniverseButton } from "@/components/refresh-universe-button";

function usePortfolioTotals() {
  const stocks = useLiveStocks();
  const byTicker = Object.fromEntries(stocks.map((s) => [s.ticker, s]));
  const total = HOLDINGS.reduce(
    (sum, h) => sum + (byTicker[h.ticker]?.price ?? 0) * h.qty,
    0,
  );
  const cost = HOLDINGS.reduce((sum, h) => sum + h.avgBuy * h.qty, 0);
  const returnAmount = total - cost;
  const returnPct = cost ? +((returnAmount / cost) * 100).toFixed(1) : 0;
  return { stocks, byTicker, total, cost, returnAmount, returnPct };
}

// 업종명은 KIS가 주는 값을 그대로 쓰므로(예: "반도체와반도체장비") 고정 태그로
// 색을 매칭하지 않고, 순서 기반 팔레트로 업종마다 구분되는 색을 준다.
const CHART_PALETTE = [
  "#3182f6",
  "#ff7a00",
  "#00a878",
  "#8b5cf6",
  "#f04452",
  "#0ea5e9",
  "#c2984f",
  "#6b7684",
];

function chartColor(index: number) {
  return CHART_PALETTE[index % CHART_PALETTE.length];
}

// "추천"(/category)·"자산"(/analysis) 탭은 nav 진입점만 숨겨 둔 상태다.
// 추천 탭은 업종 필터가 실제 업종명과 맞지 않고, 자산 탭은 예시 데이터라 정리 전까지
// 노출하지 않는다. 화면과 라우트는 남아 있어 URL로는 접근할 수 있다.
const navTabs = [
  { href: "/notifications", icon: Home, label: "홈" },
  // { href: "/category", icon: Star, label: "추천" },
  { href: "/watchlist", icon: Heart, label: "관심" },
  // { href: "/analysis", icon: AreaChart, label: "자산" },
  { href: "/alerts", icon: Bell, label: "알림" },
  // AI 추천 탭. 현재는 관리자(User.isAdmin)만 사용할 수 있고, 권한이 없으면
  // ai-picks/page.tsx에서 안내만 보여준다(탭은 숨기지 않는다).
  { href: "/ai-picks", icon: Sparkle, label: "AI 추천" },
];

const categoryIcons: Record<string, IconComponent> = {
  반도체: Cpu,
  금융: CircleDollarSign,
  바이오: Sprout,
  플랫폼: Building2,
};
const categorySectors = ["반도체", "금융", "바이오", "플랫폼"];

const filters = ["시가총액", "최근 수익률", "PER", "배당수익률", "투자 성향"];

// 홈 요약 카드 안의 "어떤 기준인가요?" 펼침. 통과 개수만 보여주면 4개가 뭔지
// 종목 상세에 들어가야만 알 수 있어서, 홈에서 바로 볼 수 있게 했어요. 기본은
// 접어 두고(목록이 아래로 밀리지 않게), 문구는 상세 화면과 같은
// SCREENER_RULE_LABELS를 씁니다. 색은 쓰지 않고 글자 위계로만 구분해요.
function ScreenerCriteria() {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2">
      <button
        aria-controls="screener-criteria"
        aria-expanded={open}
        className="flex h-11 items-center gap-1 text-[13px] font-medium text-[var(--c-fg)]"
        onClick={() => setOpen((v) => !v)}
        type="button"
      >
        {SCREENER_TOTAL_RULES}개 기준 보기
        <ChevronDown
          className={`h-4 w-4 text-[var(--c-fg-3)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open ? (
        <ol
          className="space-y-2 border-t border-[var(--c-line)] pt-3 text-[13px] leading-5 text-[var(--c-fg)]"
          id="screener-criteria"
        >
          {SCREENER_RULE_LABELS.map((label, i) => (
            <li className="flex gap-2" key={label}>
              <span className="w-4 shrink-0 tabular-nums text-[var(--c-fg-3)]">{i + 1}</span>
              <span className="break-keep">{label}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

export function NotificationsScreen() {
  const stocks = useLiveStocks();
  const passed = stocks.filter((s) => passesScreener(s));
  const [macdReboundOnly, setMacdReboundOnly] = useState(false);

  // 위 숫자는 store에 이미 로드된 전체 목록(웹소켓 실시간 병합 포함)에서
  // 클라이언트가 계산하고, 아래 리스트는 PagedStockList가 DB의 screenerOk
  // 스냅샷을 서버에서 페이지 단위로 가져와서 소스가 달라요. 마지막 배치
  // 시점 기준인 종목은 두 값이 완전히 일치하지 않을 수 있습니다.
  return (
    <AppShell>
      <HomeHeader />
      <section className="px-5 pb-8 lg:max-w-[720px] lg:px-8">
        {/* 문장 대신 숫자 자체를 크게 보여줍니다(장식 대신 숫자로 위계를 줌).
            "200종목 중 스크리너 통과"를 작은 라벨로 먼저 읽고 큰 숫자가 따라오는
            구조라 "111/200" 같은 약식 표기보다 뜻이 바로 읽혀요. */}
        {/* 요약은 B 시안: 회색 띠 위 흰 카드. 아래 종목 목록은 흰 바탕에 평면. */}
        <div className="-mx-5 bg-[var(--c-fill)] px-3 py-3 lg:mx-0 lg:rounded-lg">
        <div className="rounded-2xl bg-[var(--c-surface)] p-5">
          <p className="text-[13px] font-medium text-[var(--c-fg-3)]">
            {stocks.length > 0
              ? `${stocks.length}종목 중 스크리너 통과`
              : "스크리너 결과를 불러오고 있어요"}
          </p>
          {stocks.length > 0 ? (
            <>
              <p className="mt-1.5 text-[40px] font-bold leading-none tracking-[-0.03em] tabular-nums text-[var(--c-fg)]">
                {passed.length}
                <span className="ml-1 text-[20px] font-semibold tracking-normal">
                  종목
                </span>
              </p>
              {/* 통과 비율은 얇은 막대 하나로 보여준다. */}
              <div
                aria-label={`전체 ${stocks.length}종목 중 ${passed.length}종목`}
                className="mt-4 h-1.5 overflow-hidden rounded-[2px] bg-[var(--c-line)]"
                role="img"
              >
                <div
                  className="h-full bg-[var(--brand-fill)]"
                  style={{
                    width: `${Math.round((passed.length / stocks.length) * 100)}%`,
                  }}
                />
              </div>
            </>
          ) : null}
          <p className="mt-3 break-keep text-[13px] leading-5 text-[var(--c-fg-3)]">
            공개 지표 {SCREENER_TOTAL_RULES}개 중 {SCREENER_PASS_THRESHOLD}개
            이상 충족한 종목이에요. 수익률 예측이 아니며, 종목을 누르면 충족한
            조건을 볼 수 있어요.
          </p>
          <ScreenerCriteria />
          <HomeWatchlistLink />
        </div>
        </div>

        {/* 연동 상태·유니버스 새로고침은 관리자 계정에서만 렌더링돼요(세 컴포넌트
            모두 비관리자에겐 null). 내용이 없으면 줄 자체도 숨깁니다. */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
          <StatusPill />
          <WsStatusPill />
          <RefreshUniverseButton />
        </div>

        <div className="mt-1">
          <PagedStockList
            flat
            emptyText="조건을 충족하는 종목이 없어요."
            macdReboundOnly={macdReboundOnly}
            onMacdReboundChange={setMacdReboundOnly}
            screenerOnly
          />
        </div>
      </section>
    </AppShell>
  );
}

export function CategoryScreen() {
  const router = useRouter();
  const sector = useAdvisorStore((s) => s.searchSector);
  const setSector = useAdvisorStore((s) => s.setSearchSector);
  const stocks = useLiveStocks();

  const resultCount = stocks.filter(
    (s) => sector === "전체" || s.sector === sector,
  ).length;

  return (
    <AppShell>
      <TopBar
        title="업종별 종목"
        left={<ChevronLeft />}
        onLeftClick={() => router.back()}
        right={<Search />}
        rightHref="/search"
      />
      <section className="px-5 pb-8 pt-3 lg:max-w-[960px] lg:px-8">
        <HeaderText
          title="업종을 골라볼까요?"
          subtitle="선택한 업종 안에서 스크리너 통과 여부를 바로 확인할 수 있어요."
        />

        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {categorySectors.map((label) => {
            const Icon = categoryIcons[label];
            const active = sector === label;
            const count = stocks.filter((s) => s.sector === label).length;
            return (
              <button
                className={`relative rounded-lg border p-4 text-left transition active:scale-[0.98] ${
                  active
                    ? "border-[var(--brand)] bg-[var(--c-fill)]"
                    : "border-[var(--c-line)] bg-[var(--c-surface)]"
                }`}
                key={label}
                onClick={() => setSector(active ? "전체" : label)}
              >
                {active ? (
                  <span className="absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-full bg-[var(--brand)] text-white">
                    <Check className="h-4 w-4" />
                  </span>
                ) : null}
                <div
                  className={`grid h-11 w-11 place-items-center rounded-full ${active ? "bg-[var(--c-surface)]" : "bg-[var(--c-fill)]"}`}
                >
                  <Icon
                    className={`h-6 w-6 ${active ? "text-[var(--brand)]" : "text-[var(--c-fg-2)]"}`}
                  />
                </div>
                <p className="mt-4 text-base font-bold text-[var(--c-fg)]">
                  {label}
                </p>
                <p className="mt-1 text-sm font-medium text-[var(--c-fg-3)]">
                  {count}개 종목
                </p>
              </button>
            );
          })}
        </div>

        <SectionTitle title="필터 (준비 중)" />
        <div className="mt-3 grid gap-2 lg:grid-cols-2">
          {filters.map((filter) => (
            <button
              className="flex h-12 w-full items-center justify-between rounded-md bg-[var(--c-surface)] px-4 text-[15px] font-semibold text-[var(--c-fg)] ring-1 ring-[var(--c-line)] opacity-60"
              disabled
              key={filter}
            >
              {filter}
              <span className="flex items-center gap-2 text-[var(--c-fg-3)]">
                전체 <ChevronDown className="h-4 w-4" />
              </span>
            </button>
          ))}
        </div>

        <button
          className="mt-6 h-13 w-full rounded-md bg-[var(--brand)] text-base font-bold text-white shadow-[0_8px_20px_rgba(49,130,246,0.22)]"
          onClick={() => router.push("/search")}
        >
          결과 {resultCount}개 보기
        </button>
      </section>
    </AppShell>
  );
}

export function AnalysisScreen() {
  const router = useRouter();
  const { byTicker, total, returnAmount, returnPct } = usePortfolioTotals();

  const bySector: Record<string, number> = {};
  HOLDINGS.forEach((h) => {
    const s = byTicker[h.ticker];
    if (!s) return;
    bySector[s.sector] = (bySector[s.sector] ?? 0) + s.price * h.qty;
  });
  const sectorEntries = Object.entries(bySector).sort((a, b) => b[1] - a[1]);
  const donutStyle = buildDonutGradient(sectorEntries, total);

  return (
    <AppShell>
      <TopBar
        title="내 자산"
        left={<ChevronLeft />}
        onLeftClick={() => router.back()}
        right={<Settings />}
      />
      <section className="px-5 pb-8 pt-3 lg:max-w-[960px] lg:px-8">
        <HeaderText
          title="자산 흐름"
          subtitle="예시 보유 종목 기준으로 계산한 평가액과 배분이에요."
        />
        <StatusPill />

        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <MetricCard
            label="총 평가액"
            value={`${formatKRW(total)}원`}
            valueClassName={RESPONSIVE_TEXT.metricValue}
          />
          <MetricCard
            label="매입가 대비 손익"
            value={`${returnAmount >= 0 ? "+" : ""}${formatKRW(returnAmount)}원 (${returnPct >= 0 ? "+" : ""}${returnPct}%)`}
            positive={returnAmount >= 0}
            valueClassName={RESPONSIVE_TEXT.metricValue}
          />
        </div>

        <div className="mt-4 rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)] lg:max-w-[620px]">
          <div>
            <h2 className="text-lg font-bold text-[var(--c-fg)]">자산 배분</h2>
            <p className="mt-1 text-sm font-semibold text-[var(--c-fg-3)]">
              예시 보유 종목 {HOLDINGS.length}개 기준
            </p>
          </div>
          <div className="mt-6 flex items-center gap-6">
            <div
              className="animate-donut-in grid h-28 w-28 shrink-0 origin-center place-items-center rounded-full"
              style={{ backgroundImage: donutStyle }}
            >
              <div className="grid h-14 w-14 place-items-center rounded-full bg-[var(--c-surface)]">
                <span className="text-xs font-bold text-[var(--c-fg)]">100%</span>
              </div>
            </div>
            <div className="flex-1 space-y-3">
              {sectorEntries.map(([sec, value], i) => (
                <Allocation
                  key={sec}
                  label={sec}
                  value={`${total ? Math.round((value / total) * 100) : 0}%`}
                  color={chartColor(i)}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="mt-4 rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
          <h2 className="text-lg font-bold text-[var(--c-fg)]">보유 종목</h2>
          <div className="mt-3 space-y-2">
            {HOLDINGS.map((h) => {
              const s = byTicker[h.ticker];
              if (!s) return null;
              const ret = +(((s.price - h.avgBuy) / h.avgBuy) * 100).toFixed(1);
              return (
                <Link
                  key={h.ticker}
                  href={`/stock/${h.ticker}`}
                  className="flex items-center justify-between rounded-lg bg-[var(--c-fill)] px-3 py-2.5"
                >
                  <span className="text-sm font-bold text-[var(--c-fg)]">
                    {s.name} · {h.qty}주
                  </span>
                  <span
                    className={`text-sm font-bold ${ret >= 0 ? "text-[var(--c-up)]" : "text-[var(--c-down)]"}`}
                  >
                    {ret >= 0 ? "+" : ""}
                    {ret}%
                  </span>
                </Link>
              );
            })}
          </div>
          <p className="mt-3 text-[12px] font-medium leading-5 text-[var(--c-fg-3)]">
            실제 계좌와 연동되어 있지 않은 예시 데이터예요. 변동성·최대낙폭 같은
            지표는 시계열 데이터가 없어 정확히 계산할 수 없어 표시하지 않았어요.
          </p>
        </div>
      </section>
    </AppShell>
  );
}

function buildDonutGradient(entries: [string, number][], total: number) {
  if (!total || entries.length === 0) return "conic-gradient(#d1d6db 0 100%)";
  let acc = 0;
  const stops = entries.map(([, value], i) => {
    const from = acc;
    const pct = (value / total) * 100;
    acc += pct;
    return `${chartColor(i)} ${from}% ${acc}%`;
  });
  return `conic-gradient(${stops.join(",")})`;
}

// ---------------------------------------------------------------------------
// BackTopBar: 뒤로가기(useRouter)만 담당하는 작은 클라이언트 컴포넌트.
// 서버 컴포넌트 page.tsx(예: src/app/devices/page.tsx)가 AppShell과 함께 조합한다.
// ---------------------------------------------------------------------------
export function BackTopBar({
  title,
  right,
  rightHref,
}: {
  title: string;
  right?: React.ReactNode;
  rightHref?: string;
}) {
  const router = useRouter();
  return (
    <TopBar
      title={title}
      left={<ChevronLeft />}
      onLeftClick={() => router.back()}
      right={right}
      rightHref={rightHref}
    />
  );
}

// 마이페이지는 서버 컴포넌트(src/app/mypage/page.tsx)에서 직접 조립한다.

function HomeHeader() {
  const router = useRouter();
  return (
    <header className="flex h-14 items-center justify-between bg-[var(--c-bar)] px-5 lg:px-8">
      <h1 className="text-lg font-bold tracking-[-0.01em] text-[var(--c-bar-fg)]">
        주식 어드바이저
      </h1>
      <div className="-mr-2.5 flex items-center">
        <button
          aria-label="종목 검색"
          className="grid h-11 w-11 place-items-center rounded-md text-[var(--c-bar-fg)] active:bg-white/10"
          onClick={() => router.push("/search")}
          type="button"
        >
          <Search className="h-5 w-5" />
        </button>
        <UserMenu />
      </div>
    </header>
  );
}

// 요약 카드 맨 아래 한 줄. 예전엔 별도 카드(두 줄)였는데 첫 화면에서 종목이
// 3개밖에 안 보여서 요약 카드 안으로 넣었어요. 하단 "관심" 탭과 역할이 겹치지
// 않도록 개수와 링크만 둡니다.
function HomeWatchlistLink() {
  const { data: session } = useSession();
  const watchlistCount = useWatchlistCount();
  const loggedIn = !!session;

  return (
    <Link
      className="mt-3 flex h-12 items-center justify-between gap-3 border-t border-[var(--c-line)] text-[14px] active:bg-[var(--c-fill)]"
      href={loggedIn ? "/watchlist" : "/login"}
    >
      <span className="font-semibold text-[var(--c-fg)]">
        {loggedIn ? `관심종목 ${watchlistCount}개` : "로그인하고 관심종목 알림 받기"}
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-[var(--c-fg-3)]" />
    </Link>
  );
}

function QuickActions() {
  return (
    <section className="grid grid-cols-4 gap-1.5 rounded-lg bg-[var(--c-surface)] p-3 ring-1 ring-[var(--c-line)] lg:grid-cols-2 lg:gap-2">
      {[
        [AreaChart, "자산", "/analysis"],
        [Star, "추천", "/category"],
        [Bookmark, "관심종목", "/watchlist"],
      ].map(([Icon, label, href]) => {
        const TypedIcon = Icon as IconComponent;
        return (
          <Link
            className="flex flex-col items-center justify-center rounded-lg px-3 py-3 text-center active:scale-[0.98] lg:h-24 lg:justify-center lg:gap-1.5 lg:hover:bg-[var(--c-fill)]"
            href={href as string}
            key={label as string}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--c-fill)] lg:h-10 lg:w-10">
              <TypedIcon className="h-[18px] w-[18px] text-[var(--brand)]" />
            </span>
            <p className="mt-2 text-sm font-semibold text-[var(--c-fg)] lg:mt-0">
              {label as string}
            </p>
          </Link>
        );
      })}
    </section>
  );
}

// 종목이 많은 리스트(검색 결과, 스크리너 통과 종목 등)를 react-virtuoso로
// AppShell은 news/page.tsx 같은 서버 컴포넌트 page.tsx에서 직접 import해서,
// 서버에서 렌더링한 children(정적 콘텐츠)을 이 클라이언트 셸 안에 끼워
// 넣는 용도로도 씁니다 (DesktopSidebar/BottomNav가 usePathname을 써서
// 셸 자체는 클라이언트여야 하지만, children으로 전달되는 내용은 각자의
// 렌더링 방식을 그대로 유지해요 — React Server Components의 "서버
// 컴포넌트를 클라이언트 컴포넌트의 children으로 전달" 패턴).
export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-[var(--c-bg)] text-[var(--c-fg)]">
      <div
        className="relative mx-auto flex h-dvh w-full max-w-[430px] flex-col overflow-hidden bg-[var(--c-bg)] sm:h-[812px] sm:rounded-[24px] sm:border sm:border-[var(--c-line-strong)] lg:h-dvh lg:max-w-none lg:flex-row lg:rounded-none lg:border-0 lg:shadow-none"
        data-testid="app-webview"
      >
        <DesktopSidebar />
        <div className="min-h-0 flex-1 overflow-y-auto pb-[72px] lg:pb-0">
          <div className="mx-auto w-full lg:max-w-[1280px]">{children}</div>
        </div>
        <BottomNav />
      </div>
    </main>
  );
}

// react-query(useInfiniteQuery)로 한 번에 20개씩 서버에서 실제로 페이지네이션
// 해오는 리스트입니다. /api/universe/paged가 DB에서 skip/take로 잘라서
// 내려주고, 리스트 끝에 도달하면(IntersectionObserver) 다음 페이지를 진짜
// fetch합니다 — 프론트에서 이미 다 받아놓은 걸 자르는 흉내가 아니라, 스크롤
// 안 하면 뒷부분은 아예 요청조차 안 나가요.
function PagedStockList({
  screenerOnly,
  macdReboundOnly,
  onMacdReboundChange,
  sector,
  q,
  emptyText,
  stickyTop = "top-0",
  flat = false,
}: {
  screenerOnly?: boolean;
  macdReboundOnly?: boolean;
  // 넘기면 목록 위 줄에 "MACD 반등 기대" 스위치가 같이 나와요(홈 전용).
  onMacdReboundChange?: (next: boolean) => void;
  sector?: string;
  q?: string;
  emptyText: string;
  // 정렬 탭이 스크롤해도 화면 위에 붙어 있도록 하는 top 위치(Tailwind 클래스).
  // 위에 고정 상단바가 있는 화면(검색)은 그 높이만큼 "top-14"를 넘겨요.
  stickyTop?: "top-0" | "top-14";
  // 카드 틀 없이 화면 바탕에 바로 놓는 모양(홈 전용).
  flat?: boolean;
}) {
  const listBox = flat
    ? ""
    : "rounded-lg bg-[var(--c-surface)] px-4 ring-1 ring-[var(--c-line)]";
  // 기본 정렬은 시가총액 내림차순(서버의 "정렬 안 함" 순서와 같음). 예전엔
  // null(기본 순서)일 때 어떤 탭도 선택 표시가 안 돼서 지금 무슨 순서인지
  // 알 수 없었어요. 이제 항상 탭 하나가 선택돼 있고, 같은 탭을 다시 누르면
  // 방향만 바뀝니다.
  const [sortField, setSortField] = useState<SortField>("cap");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");

  function handleSortClick(field: SortField, naturalDirection: SortDirection) {
    if (sortField !== field) {
      setSortField(field);
      setSortDir(naturalDirection);
      return;
    }
    setSortDir(sortDir === "asc" ? "desc" : "asc");
  }

  const {
    data,
    error,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
  } = usePagedStocks({
    screenerOnly,
    macdReboundOnly,
    sector,
    q,
    sort: sortField,
    dir: sortDir,
  });

  // 리스트 맨 아래 보이지 않는 센서(sentinel)가 화면에 들어오면 자동으로
  // 다음 페이지를 불러옵니다. 참고: 리스트 영역이 화면보다 짧으면(항목이
  // 몇 개 안 남았을 때 등) 센서가 계속 보이는 상태라 스크롤 안 해도 페이지가
  // 연달아 로드될 수 있어요 — 결과적으로 데이터가 틀리진 않지만, 의도한
  // "스크롤해야 더 온다"는 느낌은 덜할 수 있습니다. 그래도 항상 동작하는
  // "더 보기" 버튼을 같이 둬서 옵저버가 안 먹히는 기기에서도 안전하게 했어요.
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasNextPage || isFetchingNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) fetchNextPage();
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const pages = data?.pages ?? [];
  // pages 자체가 안 바뀌었으면 flatMap도 다시 안 돌리도록 메모이즈. 그 위에
  // useMergedStocksWithLive가 티커별로 이전 live 참조를 기억해뒀다가 안 바뀐
  // 종목은 같은 객체를 재사용해요 — 그래야 아래 StockRow(React.memo)가 실제로
  // 리렌더를 건너뛸 수 있습니다. (자세한 이유는 live-stock.ts 참고)
  const rawStocks = useMemo(() => pages.flatMap((p) => p.stocks), [pages]);
  const stocks = useMergedStocksWithLive(rawStocks);
  const sectorAvgPer = useSectorAvgPer();
  const sectorAvgPbr = useSectorAvgPbr();
  const total = pages[0]?.total ?? 0;

  // 정렬 탭은 로딩·에러·빈 목록 상태에서도 항상 렌더링해 바로 바꿀 수 있게 한다.
  // 탭을 누를 때마다 기본 순서 → 자연 방향 → 반대 방향 → 기본 순서로 순환한다.
  // 필터(스위치)와 구분되도록 밑줄 탭 형태로 두고, 6개 탭이 폰 폭(350px)에 들어가도록
  // 간격을 16px로 맞췄다. 홈은 상단 숫자가 전체 통과 개수를 보여주므로, 종목 수는
  // 필터를 켰을 때와 스위치가 없는 화면(검색)에서만 표시한다.
  const showCount = total > 0 && (!onMacdReboundChange || !!macdReboundOnly);
  const filterRow = (
    <div className="flex h-11 items-center justify-between">
      <p className="text-[13px] text-[var(--c-fg-3)]">
        {showCount ? `${total}종목` : ""}
      </p>
      {onMacdReboundChange ? (
        <button
          aria-checked={!!macdReboundOnly}
          className="flex h-11 items-center gap-2 text-[13px] text-[var(--c-fg)]"
          onClick={() => onMacdReboundChange(!macdReboundOnly)}
          role="switch"
          type="button"
        >
          MACD 반등 기대
          <span
            className={`relative h-5 w-9 rounded-full transition-colors ${
              macdReboundOnly ? "bg-[var(--brand)]" : "bg-[var(--c-fg-4)]"
            }`}
          >
            <span
              className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                macdReboundOnly ? "translate-x-4" : ""
              }`}
            />
          </span>
        </button>
      ) : null}
    </div>
  );
  const sortRow = (
    <div
      aria-label="정렬 기준"
      className={`sticky ${stickyTop} z-10 flex items-center overflow-x-auto border-b border-[var(--c-line)] ${flat ? "bg-[var(--c-bg)]" : "bg-[var(--c-surface)]"} [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
      role="group"
    >
      {UNIVERSE_SORT_FIELDS.map((field) => {
        const active = sortField === field.value;
        const shownDirection = active ? sortDir : null;
        return (
          <button
            aria-pressed={active}
            className={`-mb-px flex h-11 shrink-0 items-center gap-1 border-b-2 px-2 text-[14px] first:pl-0 ${
              active
                ? "border-[var(--c-fg)] font-semibold text-[var(--c-fg)]"
                : "border-transparent text-[var(--c-fg-3)]"
            }`}
            key={field.value}
            onClick={() => handleSortClick(field.value, field.naturalDirection)}
            type="button"
          >
            {field.label}
            {shownDirection === "asc" ? (
              <ArrowUp className="h-3 w-3" />
            ) : shownDirection === "desc" ? (
              <ArrowDown className="h-3 w-3" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
  // 프래그먼트로 두는 이유: sortRow(sticky)의 기준 영역이 목록 전체가 되어야
  // 스크롤하는 동안 화면 위에 붙어 있을 수 있어서, 종목 행들과 같은 부모에
  // 형제로 넣어요.
  const sortTabs = (
    <>
      {showCount || onMacdReboundChange ? filterRow : null}
      {sortRow}
    </>
  );

  if (isLoading) {
    return (
      <div className={listBox}>
        {sortTabs}
        {Array.from({ length: 5 }).map((_, i) => (
          <StockRowSkeleton key={i} />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <div className={listBox}>
        {sortTabs}
        <EmptyState text="종목을 불러오지 못했어요." />
      </div>
    );
  }
  if (!stocks.length) {
    return (
      <div className={listBox}>
        {sortTabs}
        <EmptyState text={emptyText} />
      </div>
    );
  }

  return (
    <div className={listBox}>
      {sortTabs}
      {stocks.map((s) => (
        <StockRow
          key={s.ticker}
          stock={s}
          sectorAvgPer={sectorAvgPer[s.sector]}
          sectorAvgPbr={sectorAvgPbr[s.sector]}
        />
      ))}
      <div ref={sentinelRef} />
      {isFetchingNextPage ? (
        <LoadingSpinnerRow text="" />
      ) : hasNextPage ? (
        <button
          className="flex h-14 w-full items-center justify-center text-[14px] font-semibold text-[var(--brand)] active:bg-[var(--c-fill)]"
          onClick={() => fetchNextPage()}
          type="button"
        >
          더 보기 ({stocks.length}/{total})
        </button>
      ) : null}
    </div>
  );
}

function LoadingSpinnerRow({ text }: { text: string }) {
  return (
    <div className="flex items-center justify-center gap-2 border-b border-[var(--c-line)] py-6">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--c-line)] border-t-[var(--brand)]" />
      {text ? (
        <span className="text-xs font-medium text-[var(--c-fg-3)]">{text}</span>
      ) : null}
    </div>
  );
}

// 종목 리스트 첫 로딩 때, 스피너 한 줄 대신 행 모양 그대로 회색 블록으로
// 채워서 로딩이 끝나고 실제 StockRow로 바뀔 때 레이아웃이 덜 튀게 합니다.
function StockRowSkeleton() {
  return (
    <div className="flex items-center justify-between border-b border-[var(--c-line)] py-4">
      <div className="space-y-2.5">
        <div className="h-4 w-28 animate-pulse rounded bg-[var(--c-line)]" />
        <div className="h-3 w-40 animate-pulse rounded bg-[var(--c-fill)]" />
      </div>
      <div className="space-y-2.5">
        <div className="ml-auto h-4 w-16 animate-pulse rounded bg-[var(--c-line)]" />
        <div className="ml-auto h-3 w-10 animate-pulse rounded bg-[var(--c-fill)]" />
      </div>
    </div>
  );
}

function DisclaimerBar() {
  return (
    <div className="bg-[var(--c-warn-bg)] px-5 py-2 text-center text-[12px] font-semibold leading-4 text-[var(--c-warn)] lg:px-8">
      투자 자문 아님 · &quot;스크리너 통과&quot;는 공개 지표 4개를 기계적으로
      적용한 결과이며 매수·매도 추천이 아니에요
    </div>
  );
}

function DesktopSidebar() {
  const pathname = usePathname();

  return (
    <aside className="hidden w-[236px] shrink-0 border-r border-[var(--c-line)] bg-[var(--c-surface)] px-4 py-5 lg:flex lg:flex-col">
      <Link className="px-2" href="/notifications">
        <p className="text-xl font-bold tracking-[-0.02em] text-[var(--c-fg)]">
          주식 어드바이저
        </p>
      </Link>

      <nav className="mt-8 space-y-1">
        {navTabs.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              className={`flex h-11 items-center gap-3 rounded-md px-3 text-sm ${
                active
                  ? "bg-[var(--c-fill)] font-semibold text-[var(--c-fg)]"
                  : "font-medium text-[var(--c-fg-2)] hover:bg-[var(--c-fill)]"
              }`}
              href={item.href}
              key={item.label}
            >
              <item.icon className="h-5 w-5" />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}

// TopBar/IconButton은 src/components/ui-primitives.tsx로 옮겼습니다 (서버
// 컴포넌트 분리 확장 — ui-primitives.tsx 상단 주석 참고).

function HeaderText({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div>
      <h1 className="text-[23px] font-bold tracking-[-0.03em] text-[var(--c-fg)]">
        {title}
      </h1>
      <p className="mt-1 text-sm font-semibold leading-5 text-[var(--c-fg-3)]">
        {subtitle}
      </p>
    </div>
  );
}

// 스크리너 점수 막대(규칙 개수만큼 칸, 충족한 만큼 채움). 통과선 미달은 회색,
// 통과는 초록, 만점은 진한 초록으로 통과/미달이 색으로 바로 구분되게 한다.
// 홈·검색·관심종목 행에서 공통으로 쓴다.
function ScoreMeter({ pass, score }: { pass: boolean; score: number }) {
  const full = score >= SCREENER_TOTAL_RULES;
  const fill = !pass
    ? "bg-[var(--c-fg-4)]"
    : full
      ? "bg-[var(--brand-fill)]"
      : "bg-[var(--brand-fill-soft)]";
  return (
    <span aria-hidden="true" className="flex gap-0.5">
      {Array.from({ length: SCREENER_TOTAL_RULES }).map((_, i) => (
        <span
          className={`h-1.5 w-3.5 rounded-[2px] ${i < score ? fill : "bg-[var(--c-line)]"}`}
          key={i}
        />
      ))}
    </span>
  );
}

// 등락률 방향. 소수 둘째 자리에서 반올림하면 0.00%가 되는 값은 보합으로 보고
// 빨강/파랑 대신 회색, 부호 없이 보여준다(+0.00%가 상승처럼 보이던 문제).
function changeTone(chg: number): "up" | "down" | "flat" {
  if (Math.abs(chg) < 0.005) return "flat";
  return chg > 0 ? "up" : "down";
}

// 홈·검색·관심종목 행의 등락률 한 줄.
function ChangeRate({ chg }: { chg: number }) {
  const tone = changeTone(chg);
  return (
    <p
      className={`mt-0.5 text-[13px] font-medium tabular-nums ${
        tone === "up" ? "text-[var(--c-up)]" : tone === "down" ? "text-[var(--c-down)]" : "text-[var(--c-fg-3)]"
      }`}
    >
      {tone === "up" ? "+" : tone === "down" ? "-" : ""}
      {Math.abs(chg).toFixed(2)}%
    </p>
  );
}

// stock 참조가 바뀌지 않으면(이번 틱에 시세 변화 없음) 리렌더를 건너뛴다.
// useMergedStocksWithLive/useLiveStocks가 티커별 참조를 유지하므로 memo가 유효하다.
//
// 판정 라벨은 색 배지 없이 글자로만 보여준다. 빨강/파랑은 등락률 색 관례와 겹쳐
// 매수/매도 방향을 암시할 수 있기 때문이다.

const StockRow = memo(function StockRow({
  stock,
  sectorAvgPer,
  sectorAvgPbr,
}: {
  stock: Stock;
  sectorAvgPer?: number;
  sectorAvgPbr?: number;
}) {
  const score = screenerScore(stock);
  const pass = score >= SCREENER_PASS_THRESHOLD;
  const rec = getRecommendation(stock, sectorAvgPer, sectorAvgPbr);
  return (
    <Link
      href={`/stock/${stock.ticker}`}
      className="flex items-center justify-between gap-3 border-b border-[var(--c-line)] py-4 active:bg-[var(--c-fill)]"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <h3 className="truncate text-[16px] font-semibold leading-6 text-[var(--c-fg)]">
            {stock.name}
          </h3>
          <WatchlistHeartIndicator ticker={stock.ticker} />
        </div>
        <p className="mt-0.5 truncate text-[13px] text-[var(--c-fg-3)]">
          {stock.sector} · {stock.ticker}
        </p>
        {/* 스크리너 점수는 글자만 있으면 한눈에 안 읽혀서 칸 막대로 보여줘요.
            통과(기준 이상)는 파랑, 미달은 회색이라 색이 곧 정보입니다. */}
        <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[var(--c-fg-3)]">
          <ScoreMeter pass={pass} score={score} />
          <span className="sr-only">스크리너</span>
          <span className={pass ? "font-semibold text-[var(--c-fg)]" : undefined}>
            {score}/{SCREENER_TOTAL_RULES}
          </span>
          <span className="truncate">
            · {rec.label}
            {rec.tag ? `(${rec.tag})` : ""}
            {stock.macdRebound ? " · 반등 기대" : ""}
          </span>
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-[17px] font-bold tabular-nums tracking-[-0.01em] text-[var(--c-fg)]">
          {formatKRW(stock.price)}
        </p>
        <ChangeRate chg={stock.chg} />
      </div>
    </Link>
  );
});

// MACD 히스토그램이 음수(하락 모멘텀)지만 최근 며칠 연속 0에 가까워지는
// 중인 종목에 붙이는 뱃지. "반등 신호/매수 신호"가 아니라 "조짐"이라는
// 중립 문구를 씀 — screener.ts 상단 주석의 규제 회피 관례(판단이 아니라
// 상태 표시)를 그대로 따름. 리스트 행/필터 칩/상세 화면 MACD 카드 세
// 군데에서 재사용.
function MacdReboundBadge({ className }: { className?: string }) {
  return (
    <span
      className={`shrink-0 text-xs font-medium text-[var(--brand)] ${className ?? ""}`}
    >
      반등 기대
    </span>
  );
}

// 홈·검색 리스트 행의 표시 전용 하트. 토글은 종목 상세에만 있고, 버튼이 아니므로
// StockRow 전체를 감싼 <Link> 안에 둬도 된다.
function WatchlistHeartIndicator({ ticker }: { ticker: string }) {
  const watched = useIsWatched(ticker);
  // 담은 종목에만 채운 하트를 이름 옆에 보여준다.
  if (!watched) return null;
  return (
    <Heart
      aria-label="관심종목"
      className="shrink-0 text-[var(--c-up)]"
      fill="currentColor"
      role="img"
      size={13}
    />
  );
}

// EmptyState/MetricCard/Allocation/SectionHeader/SectionTitle은 전부 서버
// 컴포넌트 분리 작업으로 src/components/ui-primitives.tsx로 옮겼습니다 (위
// AppShell 주석 참고).

function BottomNav() {
  const pathname = usePathname();

  // navTabs 개수(지금 4개: 홈/관심/알림/AI 추천)에 맞춘 grid-cols-4 — 위
  // navTabs의 추천/자산 주석을 풀면 여기도 grid-cols-6으로 같이 맞춰야
  // 칸이 안 남아요. 배경은 블러 없이 불투명 흰색 + 위쪽 1px 선입니다.
  return (
    <nav className="absolute bottom-0 left-0 z-30 grid h-[68px] w-full grid-cols-4 border-t border-[var(--c-line)] bg-[var(--c-surface)] lg:hidden">
      {navTabs.map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            className={`flex flex-col items-center justify-center gap-1 text-[12px] ${
              active ? "font-semibold text-[var(--brand)]" : "font-medium text-[var(--c-fg-3)]"
            }`}
            href={item.href}
            key={item.label}
          >
            {/* Home(house)/AreaChart(chart-area)는 아이콘 안에 path가 2개예요
                — 문/축선 같은 "디테일 선"이 첫 번째, 집/차트 영역을 이루는
                "메인 도형"이 마지막(closed path)입니다. 활성일 때 메인
                도형(마지막 path)만 채우고, 디테일 선(마지막이 아닌 path)은
                상태와 상관없이 고정 회색으로 둬서 채움 위에서도 안 묻히게
                합니다. Star/Heart처럼 path가 1개뿐인 아이콘은 그 path가
                곧 마지막 path라 그대로 채워집니다. */}
            <item.icon
              className={`h-5 w-5 [&>path:not(:last-child)]:stroke-[var(--c-fg-3)] ${
                active ? "[&>path:last-child]:fill-[var(--brand)]" : ""
              }`}
            />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

// ---------------------------------------------------------------------------
// 종목별 뉴스 카드. /api/news?name=종목명으로 네이버 뉴스 검색 결과를 보여준다.
// 호재/악재 표시는 키워드 포함 여부로 단순 분류한 것이라 참고용 안내 문구를 함께 두고,
// 매매 판단에는 사용하지 않는다.
// ---------------------------------------------------------------------------
const SENTIMENT_STYLE: Record<NewsArticle["sentiment"], string> = {
  positive: "font-semibold text-[var(--c-up)]",
  negative: "font-semibold text-[var(--c-down)]",
  neutral: "text-[var(--c-fg-3)]",
};

// 상세 화면의 보기 전환(뉴스 정렬, 차트/테이블, 기간)에 공통으로 쓰는 분할 컨트롤.
function Segmented<T extends string>({
  label,
  onChange,
  options,
  value,
}: {
  label: string;
  onChange: (next: T) => void;
  options: ReadonlyArray<{ key: T; label: string }>;
  value: T;
}) {
  return (
    <div
      aria-label={label}
      className="inline-flex rounded-md bg-[var(--c-fill)] p-0.5"
      role="group"
    >
      {options.map((opt) => (
        <button
          aria-pressed={value === opt.key}
          className={`h-8 rounded-[4px] px-3 text-[13px] ${
            value === opt.key
              ? "bg-[var(--c-surface)] font-semibold text-[var(--c-fg)] ring-1 ring-[var(--c-line)]"
              : "font-medium text-[var(--c-fg-3)]"
          }`}
          key={opt.key}
          onClick={() => onChange(opt.key)}
          type="button"
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

// 라벨 왼쪽 / 값 오른쪽의 키-값 목록. 3열 지표 카드는 "2,987,000원"처럼 긴
// 값이 줄바꿈되고 마지막 줄이 비어 보였어요(bare=true면 바깥 카드 없이 줄만).
function KeyValueList({
  bare,
  items,
}: {
  bare?: boolean;
  items: Array<[string, string]>;
}) {
  return (
    <dl
      className={`divide-y divide-[var(--c-line)] ${
        bare ? "" : "rounded-lg bg-[var(--c-surface)] px-4 ring-1 ring-[var(--c-line)]"
      }`}
    >
      {items.map(([k, v]) => (
        <div className="flex items-center justify-between gap-4 py-3" key={k}>
          <dt className="text-[14px] text-[var(--c-fg-3)]">{k}</dt>
          <dd className="text-[15px] font-semibold tabular-nums text-[var(--c-fg)]">
            {v}
          </dd>
        </div>
      ))}
    </dl>
  );
}
const SENTIMENT_LABEL: Record<NewsArticle["sentiment"], string> = {
  positive: "호재 키워드",
  negative: "악재 키워드",
  neutral: "중립",
};
// 정렬 기준: "감성순"은 호재→중립→악재 순으로 먼저 묶고, 같은 그룹 안에서는
// 최신순으로 2차 정렬합니다.
const SENTIMENT_RANK: Record<NewsArticle["sentiment"], number> = {
  positive: 0,
  neutral: 1,
  negative: 2,
};
const NEWS_SORT_OPTIONS = [
  { key: "latest", label: "최신순" },
  { key: "sentiment", label: "호재순" },
] as const;
type NewsSortMode = (typeof NEWS_SORT_OPTIONS)[number]["key"];

// pubDate는 네이버가 RFC 822 형식("Fri, 14 Aug 2026 14:36:00 +0900")으로 줍니다.
// 절대 시각 대신 "10분 전"류 상대 시간으로 보여주고, 일주일 넘게 지난 기사는
// "8월 3일"처럼 날짜로 전환합니다. 렌더링 시점 기준 계산이라(실시간 카운트업
// 아님) 화면을 새로고침해야 값이 갱신돼요.
function formatNewsDate(pubDate: string): string {
  const date = new Date(pubDate);
  if (Number.isNaN(date.getTime())) return pubDate;
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60000);
  if (diffMin < 1) return "방금 전";
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}시간 전`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay}일 전`;
  return `${date.getMonth() + 1}월 ${date.getDate()}일`;
}

function sortNewsArticles(
  articles: NewsArticle[],
  mode: NewsSortMode,
): NewsArticle[] {
  const byLatest = (a: NewsArticle, b: NewsArticle) =>
    new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime();
  if (mode === "sentiment") {
    return [...articles].sort((a, b) => {
      const rankDiff =
        SENTIMENT_RANK[a.sentiment] - SENTIMENT_RANK[b.sentiment];
      return rankDiff !== 0 ? rankDiff : byLatest(a, b);
    });
  }
  return [...articles].sort(byLatest);
}

// 뉴스가 로딩 중일 때 <Suspense fallback>으로 보여주는 스켈레톤. 실제
// 카드(StockNewsCard)랑 바깥 padding/틀이 최대한 비슷해야 로딩→완료 전환이
// 덜 튀어 보여요.
function StockNewsCardSkeleton() {
  return (
    <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
      <h2 className="text-base font-bold text-[var(--c-fg)]">관련 뉴스</h2>
      <p className="mt-3 text-[13px] text-[var(--c-fg-3)]">불러오는 중...</p>
    </div>
  );
}

function StockNewsCard({ name }: { name: string }) {
  // useSuspenseQuery는 데이터가 준비될 때까지 이 컴포넌트 렌더링 자체를
  // "중단"하고 가장 가까운 <Suspense fallback>을 대신 보여줍니다. 그래서
  // 여기엔 더 이상 로딩 상태(articles === null)가 없어요 — 이 줄까지
  // 왔다는 건 이미 데이터가 있다는 뜻.
  const { data: articles } = useStockNews(name);
  const [sortMode, setSortMode] = useState<NewsSortMode>("latest");

  const sortedArticles = useMemo(
    () => sortNewsArticles(articles, sortMode),
    [articles, sortMode],
  );

  return (
    <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-[var(--c-fg)]">관련 뉴스</h2>
        {articles.length > 0 ? (
          <Segmented
            label="뉴스 정렬"
            onChange={setSortMode}
            options={NEWS_SORT_OPTIONS}
            value={sortMode}
          />
        ) : null}
      </div>
      {articles.length === 0 ? (
        <p className="mt-3 text-[13px] text-[var(--c-fg-3)]">
          최근 관련 뉴스가 없어요.
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {sortedArticles.map((a) => (
            <li key={a.link}>
              <a
                className="block"
                href={a.link}
                rel="noreferrer"
                target="_blank"
              >
                <p className="text-[12px] text-[var(--c-fg-3)]">
                  <span className={SENTIMENT_STYLE[a.sentiment]}>
                    {SENTIMENT_LABEL[a.sentiment]}
                  </span>
                  {" · "}
                  {a.eventType}
                  {" · "}
                  {formatNewsDate(a.pubDate)}
                </p>
                <p className="mt-1 line-clamp-2 text-[14px] font-semibold leading-5 text-[var(--c-fg)]">
                  {a.title}
                </p>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 주가 라인차트 + MACD(종목 상세). 같은 일봉 데이터(useDailyBars)로 함께 그려
// API 호출을 한 번으로 줄인다. 로딩·에러 처리는 StockNewsCard와 같은 Suspense 패턴.
//
// MACD는 판정을 내리지 않고 계산값만 차트로 보여준다. 주봉·월봉 MACD는 봉을
// 다시 만들어야 하는 별도 계산이라, 기간 토글 없이 일봉으로 고정한다.
function PriceLineChart({ bars }: { bars: DailyBar[] }) {
  const width = 340;
  const height = 110;
  const padX = 2;
  const closes = bars.map((b) => b.close);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const range = max - min || 1;
  const xStep = bars.length > 1 ? (width - padX * 2) / (bars.length - 1) : 0;
  const xAt = (i: number) => padX + i * xStep;
  const yAt = (v: number) => height - ((v - min) / range) * (height - 10) - 5;

  const linePath = bars
    .map((b, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(b.close).toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L${xAt(bars.length - 1).toFixed(1)},${height} L${xAt(0).toFixed(1)},${height} Z`;
  const gradientId = "price-fill-gradient";
  // 한국 시세 색 관례: 기간 시작 대비 올랐으면 빨강, 내렸으면 파랑.
  const rising = closes.length < 2 || closes[closes.length - 1] >= closes[0];
  const lineColor = rising ? "#f04452" : "#3182f6";

  return (
    <svg
      className="mt-2 w-full"
      height={height}
      preserveAspectRatio="none"
      viewBox={`0 0 ${width} ${height}`}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={lineColor} stopOpacity="0.16" />
          <stop offset="100%" stopColor={lineColor} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradientId})`} stroke="none" />
      <path
        d={linePath}
        fill="none"
        stroke={lineColor}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
      />
    </svg>
  );
}

// 일봉 데이터에 이미 있는 volume으로 거래량 막대를 그린다(추가 API 호출 없음).
function VolumeChart({ bars }: { bars: DailyBar[] }) {
  const width = 340;
  const height = 46;
  const padX = 2;
  const maxVol = Math.max(1, ...bars.map((b) => b.volume));
  const xStep = bars.length > 1 ? (width - padX * 2) / (bars.length - 1) : 0;
  const xAt = (i: number) => padX + i * xStep;
  const barWidth = Math.max(1, xStep * 0.6);

  return (
    <svg
      className="mt-2 w-full"
      height={height}
      preserveAspectRatio="none"
      viewBox={`0 0 ${width} ${height}`}
    >
      {bars.map((b, i) => {
        const barHeight = (b.volume / maxVol) * height;
        const up = i === 0 || b.close >= bars[i - 1].close;
        return (
          <rect
            fill={up ? "#f04452" : "#3182f6"}
            fillOpacity={0.55}
            height={barHeight}
            key={b.date}
            width={barWidth}
            x={xAt(i) - barWidth / 2}
            y={height - barHeight}
          />
        );
      })}
    </svg>
  );
}

function MacdChart({ points }: { points: MacdPoint[] }) {
  const width = 340;
  const height = 90;
  const padX = 2;
  const maxAbs = Math.max(
    1,
    ...points.flatMap((p) => [Math.abs(p.macd), Math.abs(p.signal), Math.abs(p.histogram)]),
  );
  const xStep = points.length > 1 ? (width - padX * 2) / (points.length - 1) : 0;
  const yMid = height / 2;
  const xAt = (i: number) => padX + i * xStep;
  const yAt = (v: number) => yMid - (v / maxAbs) * (yMid - 6);
  const barWidth = Math.max(1.5, xStep * 0.6);

  function pathFor(getValue: (p: MacdPoint) => number) {
    return points
      .map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(getValue(p)).toFixed(1)}`)
      .join(" ");
  }

  return (
    <svg
      className="mt-2 w-full"
      height={height}
      preserveAspectRatio="none"
      viewBox={`0 0 ${width} ${height}`}
    >
      <line stroke="#e5e8eb" strokeWidth={1} x1={padX} x2={width - padX} y1={yMid} y2={yMid} />
      {points.map((p, i) => {
        const y = yAt(p.histogram);
        const barHeight = Math.abs(y - yMid);
        return (
          <rect
            fill={p.histogram >= 0 ? "#f04452" : "#3182f6"}
            height={barHeight}
            key={p.date}
            width={barWidth}
            x={xAt(i) - barWidth / 2}
            y={Math.min(y, yMid)}
          />
        );
      })}
      <path
        d={pathFor((p) => p.macd)}
        fill="none"
        stroke="#3182f6"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
      />
      <path
        d={pathFor((p) => p.signal)}
        fill="none"
        stroke="#a16207"
        strokeDasharray="4 3"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
      />
    </svg>
  );
}

const CHARTS_DISPLAY_DAYS = 60;

// MACD 설명 문구(고정 텍스트). 데이터 로딩 전 스켈레톤과 로딩 후 카드가 같이 씁니다.
function MacdExplainer() {
  return (
    <p className="mt-3 border-t border-[var(--c-fill)] pt-3 text-[12px] leading-5 text-[var(--c-fg-3)]">
      단기(12일)·장기(26일) 지수이동평균의 차이(MACD선)와 그 9일
      이동평균(시그널선)이에요. MACD선이 시그널선을 위로 뚫으면 흔히
      "골든크로스", 아래로 뚫으면 "데드크로스"라고 부르지만, 이 화면은
      계산된 값을 그대로 보여줄 뿐 매매 판단을 내리지 않아요.
    </p>
  );
}

// 실제 카드(주가+거래량, MACD) 높이만큼 자리를 미리 잡아, 일봉 데이터가 도착해도
// 아래 카드가 밀리지 않게 한다(CLS 방지). 높이는 폰 폭(390px) 기준.
function StockChartsCardSkeleton() {
  return (
    <>
      <div
        className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]"
        style={{ minHeight: 258 }}
      >
        <h2 className="text-base font-bold text-[var(--c-fg)]">주가</h2>
        <p className="mt-3 text-[13px] text-[var(--c-fg-3)]">불러오는 중...</p>
      </div>
      <div
        className="flex flex-col rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]"
        style={{ minHeight: 285 }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[var(--c-fg)]">MACD</h2>
          <span className="text-[12px] font-semibold text-[var(--c-fg-3)]">12·26·9</span>
        </div>
        <p className="mt-3 text-[13px] text-[var(--c-fg-3)]">불러오는 중...</p>
        {/* 설명 문단은 데이터와 상관없는 고정 문구라 스켈레톤에도 넣어서 첫 HTML에
            포함시킵니다. 데이터가 도착한 뒤에야 나타나면, 이 문단이 첫 화면에서
            가장 큰 텍스트라 LCP가 데이터 도착 시점(약 3초)으로 밀렸어요. */}
        <div className="mt-auto">
          <MacdExplainer />
        </div>
      </div>
    </>
  );
}

function StockChartsCard({ ticker }: { ticker: string }) {
  const { data: bars } = useDailyBars(ticker);
  const macdPoints = useMemo(() => computeMacdSeries(bars), [bars]);
  const macdRebound = useMemo(() => isMacdReboundSignal(macdPoints), [macdPoints]);
  const displayBars = bars.slice(-CHARTS_DISPLAY_DAYS);
  const displayMacd = macdPoints.slice(-CHARTS_DISPLAY_DAYS);

  return (
    <>
      <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[var(--c-fg)]">주가</h2>
          <span className="text-[12px] font-semibold text-[var(--c-fg-3)]">
            최근 {displayBars.length}거래일
          </span>
        </div>
        {displayBars.length < 2 ? (
          <p className="mt-3 text-[13px] text-[var(--c-fg-3)]">데이터가 부족해요.</p>
        ) : (
          <>
            <PriceLineChart bars={displayBars} />
            <p className="mt-3 text-[12px] font-semibold text-[var(--c-fg-3)]">거래량</p>
            <VolumeChart bars={displayBars} />
          </>
        )}
      </div>

      <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-[var(--c-fg)]">MACD</h2>
            {macdRebound ? <MacdReboundBadge /> : null}
          </div>
          <span className="text-[12px] font-semibold text-[var(--c-fg-3)]">12·26·9</span>
        </div>
        {displayMacd.length < 2 ? (
          <p className="mt-3 text-[13px] text-[var(--c-fg-3)]">
            데이터가 부족해요. (MACD는 최소 35거래일치 데이터가 필요해요)
          </p>
        ) : (
          <>
            <MacdChart points={displayMacd} />
            <div className="mt-2 flex flex-wrap gap-3">
              <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--c-fg-2)]">
                <span className="h-2 w-2 rounded-full" style={{ background: "#3182f6" }} />
                MACD선
              </span>
              <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--c-fg-2)]">
                <span className="h-2 w-2 rounded-full" style={{ background: "#a16207" }} />
                시그널선
              </span>
              <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--c-fg-2)]">
                <span className="h-2 w-2 rounded-full" style={{ background: "#f04452" }} />
                모멘텀 +
              </span>
            </div>
          </>
        )}
        <MacdExplainer />
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// 업종 내 비교(종목 상세). 이미 로드된 useLiveStocks()를 업종으로 필터링한다.
// 서버가 시가총액 내림차순으로 내려주므로 다시 정렬하지 않는다. 보고 있는 종목이
// 업종 5위 밖이어도 빠지지 않게 상위 4개 + 현재 종목으로 구성한다.
// ---------------------------------------------------------------------------
function SectorPeersCard({ stock }: { stock: Stock }) {
  const allStocks = useLiveStocks();
  const peers = useMemo(() => {
    const sectorStocks = allStocks.filter((s) => s.sector === stock.sector);
    const top = sectorStocks.slice(0, 5);
    if (top.some((s) => s.ticker === stock.ticker)) return top;
    const current = sectorStocks.find((s) => s.ticker === stock.ticker);
    return current ? [...top.slice(0, 4), current] : top;
  }, [allStocks, stock.sector, stock.ticker]);

  if (peers.length < 2) return null;

  return (
    <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
      <h2 className="text-base font-bold text-[var(--c-fg)]">업종 내 비교</h2>
      <p className="mt-1 text-[12px] font-medium text-[var(--c-fg-3)]">
        {stock.sector} 시가총액 상위 종목
      </p>
      <div className="mt-3 overflow-x-auto">
        {/* 폰 폭에선 PBR 열을 숨겨서(위 지표 목록에 이 종목 PBR이 있어요) 표가
            옆으로 스크롤되지 않고 한 화면에 들어가게 했습니다. */}
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-[var(--c-fg-3)]">
              <th className="py-2 font-medium">종목명</th>
              <th className="py-2 text-right font-medium">시가총액</th>
              <th className="py-2 text-right font-medium">PER</th>
              <th className="hidden py-2 text-right font-medium sm:table-cell">PBR</th>
            </tr>
          </thead>
          <tbody>
            {peers.map((p) => (
              <tr
                className={`border-t border-[var(--c-line)] ${
                  p.ticker === stock.ticker ? "bg-[var(--c-fill)]" : ""
                }`}
                key={p.ticker}
              >
                <td
                  className={`max-w-[120px] truncate py-2.5 ${
                    p.ticker === stock.ticker
                      ? "font-bold text-[var(--c-fg)]"
                      : "font-medium text-[var(--c-fg)]"
                  }`}
                >
                  {p.name}
                </td>
                <td className="py-2.5 text-right tabular-nums text-[var(--c-fg-2)]">{p.cap}</td>
                <td className="py-2.5 text-right tabular-nums text-[var(--c-fg-2)]">
                  {p.per ? `${p.per}배` : "-"}
                </td>
                <td className="hidden py-2.5 text-right tabular-nums text-[var(--c-fg-2)] sm:table-cell">
                  {p.pbr ? `${p.pbr}배` : "-"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 재무 정보(연도별 매출·영업이익·순이익, ROE·부채비율 등, 종목 상세).
// DART 사업보고서 기반(dart-financials.ts)이라 완결된 회계연도만 오므로 최근 N개만
// 자른다. 다른 카드처럼 계산된 숫자만 보여주고 저평가·매수 신호 같은 해석은 넣지 않는다.
// ---------------------------------------------------------------------------
const FINANCIALS_DISPLAY_YEARS = 5;

function FinancialsCardSkeleton() {
  return (
    <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
      <h2 className="text-base font-bold text-[var(--c-fg)]">재무 정보</h2>
      <p className="mt-3 text-[13px] text-[var(--c-fg-3)]">불러오는 중...</p>
    </div>
  );
}

function FinancialsCard({ ticker }: { ticker: string }) {
  const { data: years } = useFinancials(ticker);
  const recent = useMemo(
    () => years.slice(-FINANCIALS_DISPLAY_YEARS),
    [years],
  );
  const latest = recent[recent.length - 1];

  return (
    <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
      <h2 className="text-base font-bold text-[var(--c-fg)]">재무 정보</h2>

      {recent.length === 0 ? (
        <p className="mt-3 break-keep text-[13px] leading-5 text-[var(--c-fg-3)]">
          공시된 재무제표가 없어요. ETF나 신규 상장 종목은 재무 정보가 없을
          수 있어요.
        </p>
      ) : (
        <>
          <div className="mt-3">
            <table className="w-full text-[13px] tabular-nums">
              <thead>
                <tr className="text-left text-[var(--c-fg-3)]">
                  <th className="py-1.5 font-semibold">결산연도</th>
                  <th className="py-1.5 text-right font-semibold">매출액</th>
                  <th className="py-1.5 text-right font-semibold">영업이익</th>
                  <th className="py-1.5 text-right font-semibold">순이익</th>
                </tr>
              </thead>
              <tbody>
                {[...recent].reverse().map((y) => (
                  <tr className="border-t border-[var(--c-fill)]" key={y.year}>
                    <td className="py-1.5 font-semibold text-[var(--c-fg)]">
                      {y.year.slice(0, 4)}
                    </td>
                    <td className="py-1.5 text-right text-[var(--c-fg-2)]">
                      {y.revenue !== null ? formatMarketCapEok(y.revenue) : "-"}
                    </td>
                    <td className="py-1.5 text-right text-[var(--c-fg-2)]">
                      {y.operatingProfit !== null
                        ? formatMarketCapEok(y.operatingProfit)
                        : "-"}
                    </td>
                    <td className="py-1.5 text-right text-[var(--c-fg-2)]">
                      {y.netIncome !== null ? formatMarketCapEok(y.netIncome) : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {latest ? (
            <div className="mt-4 border-t border-[var(--c-line)]">
              <KeyValueList
                bare
                items={[
                  ["영업이익률", latest.opMarginPct !== null ? `${latest.opMarginPct}%` : "-"],
                  ["ROE", latest.roe !== null ? `${latest.roe}%` : "-"],
                  ["부채비율", latest.debtRatio !== null ? `${latest.debtRatio}%` : "-"],
                  ["EPS", latest.eps !== null ? `${formatKRW(latest.eps)}원` : "-"],
                ]}
              />
            </div>
          ) : null}
        </>
      )}

      {recent.length > 0 ? (
        <p className="mt-3 border-t border-[var(--c-fill)] pt-3 text-[12px] leading-5 text-[var(--c-fg-3)]">
          금융감독원 전자공시(DART) 사업보고서의 연결재무제표 기준이에요. ROE는
          기말 자본으로, 영업이익률·부채비율은 공시 숫자로 직접 계산했고, 금융
          회사처럼 해당 항목이 없으면 &quot;-&quot;로 보여줘요. 완결된 결산연도까지만
          반영하고, 계산된 값을 그대로 보여줄 뿐 매매 판단을 내리지 않아요.
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 투자자 매매동향(외국인/기관/개인 순매수 추이) — 종목 상세 화면.
// StockNewsCard와 같은 Suspense 패턴(useSuspenseQuery + <Suspense>)이라
// 로딩/에러 처리는 그쪽 주석 참고. 이 섹션에서만 필요한 건: 기간(일/주/달/연)
// 선택 + 보기 모드(차트/테이블) 선택 — 둘 다 이 컴포넌트의 로컬 state로
// 충분해요(다른 화면으로 안 옮겨가니 useAdvisorStore로 뺄 필요 없음, 새로고침
// 버튼 로딩 상태 때와는 다른 케이스).
// ---------------------------------------------------------------------------
type InvestorViewMode = "chart" | "table";

const INVESTOR_SERIES: {
  label: string;
  color: string;
  value: (p: InvestorTrendPoint) => number;
}[] = [
  { label: "외국인", color: "#4f46e5", value: (p) => p.frgnNetAmount },
  { label: "기관", color: "#00a878", value: (p) => p.orgnNetAmount },
  { label: "개인", color: "#c2410c", value: (p) => p.prsnNetAmount },
];

// 차트/테이블에 한 번에 너무 많은 점을 넣으면 안 보이니, 최근 이만큼만.
const INVESTOR_TREND_DISPLAY_LIMIT = 30;

function InvestorTrendCardSkeleton() {
  return (
    <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
      <h2 className="text-base font-bold text-[var(--c-fg)]">투자자 매매동향</h2>
      <p className="mt-3 text-[13px] text-[var(--c-fg-3)]">불러오는 중...</p>
    </div>
  );
}

function InvestorTrendChart({ points }: { points: InvestorTrendPoint[] }) {
  const width = 600;
  const height = 160;
  const padX = 6;
  const padY = 14;
  const maxAbs = Math.max(
    1,
    ...points.flatMap((p) => INVESTOR_SERIES.map((s) => Math.abs(s.value(p)))),
  );
  const xStep =
    points.length > 1 ? (width - padX * 2) / (points.length - 1) : 0;
  const yMid = height / 2;
  const xAt = (i: number) => padX + i * xStep;
  const yAt = (v: number) => yMid - (v / maxAbs) * (yMid - padY);

  function pathFor(getValue: (p: InvestorTrendPoint) => number) {
    return points
      .map(
        (p, i) =>
          `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(getValue(p)).toFixed(1)}`,
      )
      .join(" ");
  }

  return (
    <div className="mt-3">
      <svg
        className="w-full"
        height={height}
        preserveAspectRatio="none"
        viewBox={`0 0 ${width} ${height}`}
      >
        {/* 0 기준선 — 이 위는 순매수(+), 아래는 순매도(-) */}
        <line
          stroke="#e5e8eb"
          strokeWidth={1}
          x1={padX}
          x2={width - padX}
          y1={yMid}
          y2={yMid}
        />
        {INVESTOR_SERIES.map((s) => (
          <path
            d={pathFor(s.value)}
            fill="none"
            key={s.label}
            stroke={s.color}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
          />
        ))}
      </svg>
      <div className="mt-2 flex flex-wrap gap-3">
        {INVESTOR_SERIES.map((s) => (
          <span
            className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--c-fg-2)]"
            key={s.label}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: s.color }}
            />
            {s.label}
          </span>
        ))}
      </div>
      {points.length > 0 ? (
        <div className="mt-1 flex justify-between text-[10px] text-[var(--c-fg-3)]">
          <span>{points[0].label}</span>
          <span>{points[points.length - 1].label}</span>
        </div>
      ) : null}
    </div>
  );
}

function InvestorTrendTable({ points }: { points: InvestorTrendPoint[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[420px] text-[12px]">
        <thead>
          <tr className="text-left text-[var(--c-fg-3)]">
            <th className="py-1.5 font-semibold">기간</th>
            <th className="py-1.5 text-right font-semibold">종가</th>
            {INVESTOR_SERIES.map((s) => (
              <th className="py-1.5 text-right font-semibold" key={s.label}>
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...points].reverse().map((p) => (
            <tr className="border-t border-[var(--c-fill)]" key={p.key}>
              <td className="py-1.5 font-semibold text-[var(--c-fg)]">{p.label}</td>
              <td className="py-1.5 text-right text-[var(--c-fg-2)]">
                {formatKRW(p.close)}
              </td>
              {INVESTOR_SERIES.map((s) => {
                const v = s.value(p);
                return (
                  <td
                    className={`py-1.5 text-right font-semibold ${v >= 0 ? "text-[var(--c-up)]" : "text-[var(--c-down)]"}`}
                    key={s.label}
                  >
                    {formatNetAmountEok(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InvestorTrendCard({ ticker }: { ticker: string }) {
  // useSuspenseQuery라 여기 온 시점엔 이미 데이터가 있음(StockNewsCard와 동일).
  const { data: days } = useInvestorTrend(ticker);
  const [period, setPeriod] = useState<InvestorTrendPeriod>("day");
  const [viewMode, setViewMode] = useState<InvestorViewMode>("chart");

  const points = useMemo(
    () =>
      aggregateInvestorTrend(days, period).slice(-INVESTOR_TREND_DISPLAY_LIMIT),
    [days, period],
  );

  return (
    <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-[var(--c-fg)]">투자자 매매동향</h2>
        <Segmented<InvestorViewMode>
          label="보기 방식"
          onChange={setViewMode}
          options={[
            { key: "chart", label: "차트" },
            { key: "table", label: "테이블" },
          ]}
          value={viewMode}
        />
      </div>

      <div className="mt-3">
        <Segmented<InvestorTrendPeriod>
          label="기간"
          onChange={setPeriod}
          options={INVESTOR_TREND_PERIODS.map((p) => ({
            key: p.value,
            label: p.label,
          }))}
          value={period}
        />
      </div>

      {points.length === 0 ? (
        <p className="mt-3 text-[13px] text-[var(--c-fg-3)]">데이터가 없어요.</p>
      ) : viewMode === "chart" ? (
        <InvestorTrendChart points={points} />
      ) : (
        <InvestorTrendTable points={points} />
      )}

      <p className="mt-3 border-t border-[var(--c-fill)] pt-3 text-[12px] leading-5 text-[var(--c-fg-3)]">
        KIS 종목별 투자자매매동향(일별) 기준 순매수 거래대금이에요. 당일
        데이터는 장 종료 후 반영됩니다.
      </p>
    </div>
  );
}

// 종목 상세의 데이터 카드(차트·재무·투자자동향·뉴스)는 서버에서 렌더링하지 않고
// 브라우저에서만 불러옵니다. 이 카드들의 훅(useSuspenseQuery)은 서버 렌더링 때도
// 실행돼서, 정적 생성(빌드/ISR) 중에 외부 API(KIS·DART·뉴스)와 우리 API를 종목마다
// 호출하고 그 결과를 HTML에 굳혀버려요. 첫 HTML에는 스켈레톤만 담고(자리를 잡아서
// 화면이 안 흔들리게), 데이터는 화면이 열린 뒤에 채웁니다.
const subscribeNoop = () => () => {};
function ClientSuspense({
  fallback,
  children,
}: {
  fallback: React.ReactNode;
  children: React.ReactNode;
}) {
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  return mounted ? <Suspense fallback={fallback}>{children}</Suspense> : fallback;
}

export function StockDetailScreen({ ticker }: { ticker: string }) {
  const router = useRouter();
  const stock = useLiveStock(ticker);
  // stock이 없어도(종목을 못 찾은 경우) 훅 호출 순서는 항상 같아야 해서
  // (React Hooks 규칙) 아래 early return보다 먼저 호출합니다.
  const sectorAvgPer = useSectorAvgPer();
  const sectorAvgPbr = useSectorAvgPbr();
  // 훅 호출 순서를 지키려고 stock 유무와 무관하게 항상 호출(ticker prop
  // 기준이라 stock이 아직 null이어도 문제 없음).
  const heart = useWatchlistHeart(ticker);

  if (!stock) {
    return (
      <AppShell>
        <TopBar
          title="종목 정보"
          left={<ChevronLeft />}
          onLeftClick={() => router.back()}
        />
        <div className="px-5 py-16 text-center text-sm font-semibold text-[var(--c-fg-3)]">
          종목을 찾을 수 없어요.
        </div>
      </AppShell>
    );
  }

  const checks = screenerChecks(stock);
  const score = screenerScore(stock);
  const rec = getRecommendation(
    stock,
    sectorAvgPer[stock.sector],
    sectorAvgPbr[stock.sector],
  );
  const tone = changeTone(stock.chg);

  return (
    <AppShell>
      <TopBar
        title={stock.name}
        left={<ChevronLeft />}
        onLeftClick={() => router.back()}
        right={
          <Heart
            className={`h-5 w-5 ${heart.watched ? "text-[var(--c-up)]" : ""}`}
            fill={heart.watched ? "currentColor" : "none"}
          />
        }
        onRightClick={() => heart.toggle()}
      />
      <section className="space-y-4 px-5 pb-8 pt-3 lg:max-w-[640px] lg:px-8">
        <StatusPill />

        <div>
          <p className="text-sm font-bold text-[var(--c-fg-3)]">
            {stock.sector} · {stock.ticker}
          </p>
          <p className="mt-1 text-[30px] font-bold tracking-[-0.03em] text-[var(--c-fg)]">
            {formatKRW(stock.price)}원
          </p>
          <p
            className={`mt-1 text-sm font-bold ${tone === "up" ? "text-[var(--c-up)]" : tone === "down" ? "text-[var(--c-down)]" : "text-[var(--c-fg-3)]"}`}
          >
            {tone === "up" ? "▲ " : tone === "down" ? "▼ " : ""}
            {Math.abs(stock.chg).toFixed(2)}% 오늘
          </p>
          {heart.error ? (
            <p className="mt-1 text-xs font-semibold text-[var(--c-up)]">
              {heart.error}
            </p>
          ) : null}
        </div>

        <ErrorBoundary
          fallback={(error) => (
            <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
              <h2 className="text-base font-bold text-[var(--c-fg)]">주가</h2>
              <p className="mt-3 text-[13px] leading-5 text-[var(--c-fg-3)]">
                {error.message || "일봉 데이터를 불러오지 못했어요."}
              </p>
            </div>
          )}
          resetKey={stock.ticker}
        >
          <ClientSuspense fallback={<StockChartsCardSkeleton />}>
            <StockChartsCard ticker={stock.ticker} />
          </ClientSuspense>
        </ErrorBoundary>

        <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[var(--c-fg)]">
              조건 충족 현황
            </h2>
            <span className="text-sm font-semibold text-[var(--c-fg)]">
              {rec.label}
            </span>
          </div>
          <p className="mt-2 text-[13px] leading-5 text-[var(--c-fg-2)]">
            {rec.reason}
          </p>
          <p className="mt-3 border-t border-[var(--c-fill)] pt-3 text-[12px] leading-5 text-[var(--c-fg-3)]">
            아래 {SCREENER_TOTAL_RULES}개 공개 지표 조건식과 업종 평균 대비
            PER·PBR만으로 계산한 결과입니다.
          </p>
        </div>

        <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[var(--c-fg)]">
              스크리너 조건 충족 현황
            </h2>
            <span
              className={`text-sm font-bold ${score >= SCREENER_PASS_THRESHOLD ? "text-[var(--brand)]" : "text-[var(--c-fg-3)]"}`}
            >
              {score}/{SCREENER_TOTAL_RULES}
            </span>
          </div>
          <ul className="mt-3 space-y-2.5">
            {checks.map((c) => (
              <li
                key={c.label}
                className="flex items-center gap-2.5 text-[13px] leading-5"
              >
                <span
                  className={`grid h-4 w-4 shrink-0 place-items-center rounded-full ${
                    c.pass ? "bg-[var(--c-brand-bg)]" : "bg-[var(--c-fill)]"
                  }`}
                >
                  {c.pass ? (
                    <Check
                      className="h-2.5 w-2.5 text-[var(--brand)]"
                      strokeWidth={3}
                    />
                  ) : (
                    <span className="h-1 w-1 rounded-full bg-[var(--c-fg-4)]" />
                  )}
                </span>
                <span className={c.pass ? "text-[var(--c-fg)]" : "text-[var(--c-fg-3)]"}>
                  {c.label}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 border-t border-[var(--c-fill)] pt-3 text-[12px] leading-5 text-[var(--c-fg-3)]">
            위 {SCREENER_TOTAL_RULES}개 규칙은 전부 공개 지표로 계산됩니다. AI의
            판단이 아니라 조건식 결과이며, {SCREENER_PASS_THRESHOLD}개 이상 충족
            시 홈 화면의 &quot;스크리너 통과&quot;에 노출됩니다.
          </p>
        </div>

        <KeyValueList
          items={[
            ["시가총액", stock.cap],
            ["PER", `${stock.per}배`],
            ...(stock.pbr
              ? ([["PBR", `${stock.pbr}배`]] as Array<[string, string]>)
              : []),
            ["52주 최고", `${formatKRW(stock.hi)}원`],
            ["52주 최저", `${formatKRW(stock.lo)}원`],
          ]}
        />

        <SectorPeersCard stock={stock} />

        <ErrorBoundary
          fallback={(error) => (
            <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
              <h2 className="text-base font-bold text-[var(--c-fg)]">재무 정보</h2>
              <p className="mt-3 text-[13px] leading-5 text-[var(--c-fg-3)]">
                {error.message || "재무 정보를 불러오지 못했어요."}
              </p>
            </div>
          )}
          resetKey={stock.ticker}
        >
          <ClientSuspense fallback={<FinancialsCardSkeleton />}>
            <FinancialsCard ticker={stock.ticker} />
          </ClientSuspense>
        </ErrorBoundary>

        <ErrorBoundary
          fallback={(error) => (
            <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
              <h2 className="text-base font-bold text-[var(--c-fg)]">
                투자자 매매동향
              </h2>
              <p className="mt-3 text-[13px] leading-5 text-[var(--c-fg-3)]">
                {error.message || "투자자매매동향을 불러오지 못했어요."}
              </p>
            </div>
          )}
          resetKey={stock.ticker}
        >
          <ClientSuspense fallback={<InvestorTrendCardSkeleton />}>
            <InvestorTrendCard ticker={stock.ticker} />
          </ClientSuspense>
        </ErrorBoundary>

        <ErrorBoundary
          fallback={(error) => (
            <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
              <h2 className="text-base font-bold text-[var(--c-fg)]">관련 뉴스</h2>
              <p className="mt-3 text-[13px] leading-5 text-[var(--c-fg-3)]">
                {error.message || "뉴스를 불러오지 못했어요."}
              </p>
            </div>
          )}
          resetKey={stock.ticker}
        >
          <ClientSuspense fallback={<StockNewsCardSkeleton />}>
            <StockNewsCard name={stock.name} />
          </ClientSuspense>
        </ErrorBoundary>
      </section>
    </AppShell>
  );
}

export function SearchScreen() {
  const router = useRouter();
  const query = useAdvisorStore((s) => s.searchQuery);
  const sector = useAdvisorStore((s) => s.searchSector);
  const setQuery = useAdvisorStore((s) => s.setSearchQuery);
  const setSector = useAdvisorStore((s) => s.setSearchSector);
  const stocks = useLiveStocks();

  // DB 유니버스는 종목마다 KIS 업종명이 그대로 들어있어서(스크린 디자인 때
  // 쓰던 "반도체/플랫폼/2차전지" 같은 고정 태그와 다를 수 있음) 필터 버튼은
  // 지금 로드된 종목들의 실제 업종명을 그대로 뽑아 씁니다. (이건 이미
  // store에 로드돼있는 전체 목록에서 뽑는 거라 페이지네이션이랑 무관해요.)
  const sectorOptions = [
    "전체",
    ...Array.from(new Set(stocks.map((s) => s.sector))).sort(),
  ];

  // 검색어는 타이핑할 때마다 바로 서버에 쏘면 요청이 너무 잦아지니, 300ms
  // debounce를 걸어서 입력이 잠깐 멈췄을 때만 실제 쿼리(react-query)가
  // 나가도록 합니다. 입력창 자체는 debounce 없이 바로 반응해요.
  const [debouncedQuery, setDebouncedQuery] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <AppShell>
      <TopBar
        title="종목 검색"
        left={<ChevronLeft />}
        onLeftClick={() => router.back()}
      />
      <section className="space-y-4 px-5 pb-8 pt-3 lg:max-w-[720px] lg:px-8">
        <div className="flex items-center gap-2 rounded-md bg-[var(--c-surface)] px-4 py-3 ring-1 ring-[var(--c-line)]">
          <Search className="h-4 w-4 text-[var(--c-fg-3)]" />
          <input
            autoFocus
            className="w-full bg-transparent text-sm font-medium text-[var(--c-fg)] outline-none placeholder:text-[var(--c-fg-4)]"
            onChange={(e) => setQuery(e.target.value)}
            placeholder="종목명 또는 코드 검색"
            value={query}
          />
        </div>

        {/* 업종이 25개가 넘어 한 줄 가로 스크롤로 두고(결과 목록이 밀리지 않게),
            -mx-5/px-5로 화면 가장자리까지 스크롤되게 한다. */}
        <div
          aria-label="업종 필터"
          className="-mx-5 flex gap-2 overflow-x-auto px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:mx-0 lg:flex-wrap lg:px-0"
          role="group"
        >
          {sectorOptions.map((sec) => (
            <button
              aria-pressed={sector === sec}
              className={`h-9 shrink-0 rounded-md px-3 text-[13px] font-medium ${
                sector === sec
                  ? "bg-[var(--c-fg)] text-[var(--c-bg)]"
                  : "border border-[var(--c-line)] bg-[var(--c-surface)] text-[var(--c-fg-2)]"
              }`}
              key={sec}
              onClick={() => setSector(sec)}
              type="button"
            >
              {sec}
            </button>
          ))}
        </div>

        <PagedStockList
          emptyText="일치하는 종목이 없어요."
          q={debouncedQuery}
          sector={sector}
          stickyTop="top-14"
        />
      </section>
    </AppShell>
  );
}

// 관심종목 목록 로딩 중(useWatchlistQuery의 <Suspense> fallback) 보여주는
// 스켈레톤. TopBar는 이 아래(WatchlistScreen)에서 항상 먼저 그려지고, 여기
// 안쪽(검색창~목록)만 로딩 동안 이걸로 대체돼요.
function WatchlistBodySkeleton() {
  return (
    <section className="space-y-4 px-5 pb-8 pt-3 lg:max-w-[720px] lg:px-8">
      <EmptyState text="불러오는 중..." />
    </section>
  );
}

// ---------------------------------------------------------------------------
// "알림" 탭: 공시 알림 켜기/끄기. 값이 하나라 useState + fetch로 처리하고,
// useWatchlistHeart와 같은 방식(먼저 반영, 실패 시 되돌림)으로 토글이 바로 반응한다.
// ---------------------------------------------------------------------------
export function AlertSettingsScreen() {
  const router = useRouter();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/notification-settings")
      .then((res) => res.json())
      .then((data) => {
        if (data.ok) setEnabled(data.enabled);
        else setError(data.message ?? "불러오지 못했어요.");
      })
      .catch(() => setError("서버에 연결할 수 없어요."));
  }, []);

  async function toggle() {
    if (enabled === null || saving) return;
    const next = !enabled;
    setEnabled(next);
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/notification-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const data = await res.json();
      if (!data.ok) {
        setEnabled(!next);
        setError(data.message ?? "저장하지 못했어요.");
      }
    } catch {
      setEnabled(!next);
      setError("서버에 연결할 수 없어요.");
    } finally {
      setSaving(false);
    }
  }

  const [testing, setTesting] = useState(false);
  const [testStatus, setTestStatus] = useState<{ ok: boolean; message: string } | null>(null);

  // 공시를 기다리지 않고 이 계정의 기기로 푸시가 도달하는지 확인하는 테스트 버튼.
  // 공시 감지 로직(dart-poll.ts)과는 무관하게 sendPush()만 호출한다.
  async function sendTestPush() {
    if (testing) return;
    setTesting(true);
    setTestStatus(null);
    try {
      const res = await fetch("/api/notification-settings/test", { method: "POST" });
      const data = await res.json();
      setTestStatus({ ok: data.ok, message: data.message ?? "" });
    } catch {
      setTestStatus({ ok: false, message: "서버에 연결할 수 없어요." });
    } finally {
      setTesting(false);
    }
  }

  return (
    <AppShell>
      <TopBar title="알림" left={<ChevronLeft />} onLeftClick={() => router.back()} />
      <section className="px-5 pb-8 pt-3 lg:max-w-[640px] lg:px-8">
        <div className="rounded-lg bg-[var(--c-surface)] p-4 ring-1 ring-[var(--c-line)]">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-[var(--c-fg)]">공시 알림</h2>
              <p className="mt-1 text-[13px] leading-5 text-[var(--c-fg-3)]">
                실적·자본변동 등 중요한 공시가 등록되면 휴대폰 알림으로
                알려드려요. 관심종목 등록 여부와 무관하게 앱에서 다루는
                시가총액 상위 200종목이 대상이에요.
              </p>
            </div>
            <button
              aria-checked={!!enabled}
              aria-label="공시 알림"
              className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50 ${
                enabled ? "bg-[var(--brand)]" : "bg-[var(--c-fg-4)]"
              }`}
              disabled={enabled === null || saving}
              role="switch"
              onClick={toggle}
              type="button"
            >
              <span
                className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white transition-transform ${
                  enabled ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>
          {error ? (
            <p className="mt-3 text-[13px] font-semibold text-[var(--c-up)]">{error}</p>
          ) : null}
        </div>
        <p className="mt-3 break-keep text-[12px] leading-5 text-[var(--c-fg-3)]">
          휴대폰 자체 알림 권한이 꺼져 있으면 이 설정과 상관없이 알림이 안 와요.
          기기 설정에서도 알림 권한을 확인해 주세요.
        </p>

        <button
          className="mt-4 h-12 w-full rounded-md border border-[var(--c-line-strong)] bg-[var(--c-surface)] text-[15px] font-semibold text-[var(--c-fg)] active:bg-[var(--c-fill)] disabled:opacity-50"
          disabled={testing}
          onClick={sendTestPush}
          type="button"
        >
          {testing ? "보내는 중..." : "테스트 알림 보내기"}
        </button>
        {testStatus ? (
          <p
            className={`mt-2 text-[13px] font-semibold ${
              testStatus.ok ? "text-[var(--brand)]" : "text-[var(--c-up)]"
            }`}
          >
            {testStatus.message}
          </p>
        ) : null}
      </section>
    </AppShell>
  );
}

export function WatchlistScreen({
  initialItems,
}: {
  // 서버 컴포넌트(app/watchlist/page.tsx)가 DB에서 직접 읽어서 넘겨주는
  // 초기 목록 — SSR 쿠키 문제 피하려고 씀(use-watchlist.ts 주석 참고).
  initialItems?: WatchlistItem[];
} = {}) {
  const router = useRouter();
  return (
    <AppShell>
      <TopBar
        title="관심종목"
        left={<ChevronLeft />}
        onLeftClick={() => router.back()}
      />
      <ErrorBoundary
        fallback={(error) => (
          <section className="px-5 pb-8 pt-3 lg:max-w-[720px] lg:px-8">
            <EmptyState
              text={error.message || "관심종목을 불러오지 못했어요."}
            />
          </section>
        )}
      >
        <Suspense fallback={<WatchlistBodySkeleton />}>
          <WatchlistBody initialItems={initialItems} />
        </Suspense>
      </ErrorBoundary>
    </AppShell>
  );
}

// items 로딩(useWatchlistQuery)이 끝난 뒤에만 마운트되는 실제 화면 내용.
// TopBar를 이 컴포넌트 밖(WatchlistScreen)으로 뺀 이유는, useSuspenseQuery가
// 데이터를 기다리는 동안 이 컴포넌트 전체가 <Suspense fallback>으로
// 대체되기 때문 — TopBar까지 이 안에 있으면 로딩 중엔 뒤로가기 버튼도 같이
// 사라져버려요.
function WatchlistBody({ initialItems }: { initialItems?: WatchlistItem[] }) {
  const queryClient = useQueryClient();
  const universeStocks = useLiveStocks();
  const { data: items } = useWatchlistQuery(initialItems);

  const [query, setQuery] = useState("");
  const [busyTicker, setBusyTicker] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inputFocused, setInputFocused] = useState(false);
  const [showAllCandidates, setShowAllCandidates] = useState(true);
  // 종목 추가 버튼(onMouseDown preventDefault) 때문에 브라우저에 따라 탭해도
  // input이 blur되지 않는 경우가 있어서, 추가가 끝나면 이 ref로 명시적으로
  // blur()를 걸어 드롭다운을 닫고 모바일 키보드도 내려가게 합니다.
  const searchInputRef = useRef<HTMLInputElement>(null);
  // 추가 요청이 서버 왕복하는 동안(POST → 실시간 구독 → refetch) 화면에
  // 아무 반응이 없으면 사용자가 버튼이 안 눌린 줄 알 수 있어서, 낙관적으로
  // 리스트 맨 위에 스켈레톤 카드를 하나 끼워둡니다. Suspense를 다시 태우면
  // WatchlistBody 전체가 깜빡이니까(전체 로딩용 Suspense와는 별개 문제),
  // 이건 그냥 로컬 state로 처리합니다.
  const [pendingAdd, setPendingAdd] = useState<{
    ticker: string;
    name: string;
  } | null>(null);

  const refetchWatchlist = useCallback(
    () => queryClient.invalidateQueries({ queryKey: WATCHLIST_QUERY_KEY }),
    [queryClient],
  );

  const watchedTickers = new Set(items.map((i) => i.ticker));

  // 추가 후보는 "지금 유니버스(top 200)에 있고, 아직 관심종목이 아닌" 종목만.
  // stock-advisor-server가 DB Stock 테이블에 없는 종목은 실시간 갱신을 못 해서
  // (RealtimeUpdateService 참고) 유니버스 밖 종목은 애초에 후보에서 뺐어요.
  //
  // 기본값은 스크리너 통과(추천) 종목만 후보로 보여주고, "전체 종목 보기"를
  // 눌러야 200종목 전체가 후보로 나옵니다. 입력창에 아무것도 안 쳤어도
  // focus만 하면 해당 풀의 상위 종목이 최대 20개, 검색어를 치면 그 풀 안에서
  // 이름/코드 일치하는 것만 최대 8개 보여줍니다.
  const trimmedQuery = query.trim();
  // 홈 검색(Prisma contains)과 동작을 맞추기 위해 대소문자 구분 없이 비교한다.
  const lowerQuery = trimmedQuery.toLowerCase();
  const notWatched = universeStocks.filter(
    (s) => !watchedTickers.has(s.ticker),
  );
  const recommendedPool = notWatched.filter((s) => passesScreener(s));
  const candidatePool = showAllCandidates ? notWatched : recommendedPool;
  const candidates = trimmedQuery
    ? candidatePool
        .filter(
          (s) =>
            s.name.toLowerCase().includes(lowerQuery) ||
            s.ticker.toLowerCase().includes(lowerQuery),
        )
        .slice(0, 8)
    : inputFocused
      ? candidatePool.slice(0, 20)
      : [];

  async function addTicker(ticker: string, name: string) {
    setBusyTicker(ticker);
    setError(null);
    setPendingAdd({ ticker, name });
    try {
      const res = await fetch(`/api/watchlist/${ticker}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // body: JSON.stringify({ ticker }),
      });
      const data = await res.json();
      if (!data.ok) {
        setError(data.message ?? "추가에 실패했어요.");
        return;
      }
      setQuery("");
      await refetchWatchlist();
      // 추가 성공 후엔 드롭다운을 닫고 모바일 키보드도 내려가게 함.
      setInputFocused(false);
      searchInputRef.current?.blur();
    } catch {
      setError("서버에 연결할 수 없어요.");
    } finally {
      setBusyTicker(null);
      setPendingAdd(null);
    }
  }

  async function removeTicker(ticker: string) {
    setBusyTicker(ticker);
    try {
      await fetch(`/api/watchlist/${ticker}`, { method: "DELETE" });
      await refetchWatchlist();
    } finally {
      setBusyTicker(null);
    }
  }

  return (
    <section className="space-y-4 px-5 pb-8 pt-3 lg:max-w-[720px] lg:px-8">
      <div className="flex items-center justify-between">
        <WsStatusPill />
        <p className="text-sm font-bold text-[var(--c-fg-3)]">
          {items.length}/{WATCHLIST_LIMIT}개
        </p>
      </div>

      <div className="relative">
        <div className="flex items-center gap-2 rounded-md bg-[var(--c-surface)] px-4 py-3 ring-1 ring-[var(--c-line)]">
          <Search className="h-4 w-4 text-[var(--c-fg-3)]" />
          <input
            className="w-full bg-transparent text-sm font-medium text-[var(--c-fg)] outline-none placeholder:text-[var(--c-fg-4)]"
            onBlur={() => setInputFocused(false)}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setInputFocused(true)}
            placeholder="종목명 또는 코드 검색"
            ref={searchInputRef}
            value={query}
          />
        </div>
        {candidates.length ? (
          <div className="absolute z-10 mt-1 max-h-72 w-full space-y-1 overflow-y-auto rounded-lg bg-[var(--c-surface)] p-2 shadow-[0_4px_16px_rgba(25,31,40,0.06)] ring-1 ring-[var(--c-line)]">
            {candidates.map((s) => (
              <button
                className="flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left text-sm font-semibold text-[var(--c-fg)] hover:bg-[var(--c-fill)] disabled:opacity-50"
                disabled={busyTicker === s.ticker}
                key={s.ticker}
                // input이 blur되기 전에 클릭 이벤트가 씹히지 않도록, mousedown에서
                // 기본 동작(포커스 이동)을 막아둡니다. 이게 없으면 버튼을 누르는
                // 순간 input이 먼저 blur되면서 목록이 사라져 클릭이 안 먹혀요.
                onClick={() => addTicker(s.ticker, s.name)}
                onMouseDown={(e) => e.preventDefault()}
              >
                <span>
                  {s.name}{" "}
                  <span className="text-xs font-medium text-[var(--c-fg-3)]">
                    {s.ticker}
                  </span>
                </span>
                <span className="text-xs font-bold text-[var(--brand)]">추가</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* <div className="flex items-center gap-1.5">
        <button
          className={`rounded-full px-3 py-1.5 text-xs font-bold ${
            !showAllCandidates
              ? "bg-[var(--c-fg)] text-[var(--c-bg)]"
              : "bg-[var(--c-surface)] text-[var(--c-fg-3)] ring-1 ring-[var(--c-line)]"
          }`}
          onClick={() => setShowAllCandidates(false)}
          type="button"
        >
          추천종목만
        </button>
        <button
          className={`rounded-full px-3 py-1.5 text-xs font-bold ${
            showAllCandidates
              ? "bg-[var(--c-fg)] text-[var(--c-bg)]"
              : "bg-[var(--c-surface)] text-[var(--c-fg-3)] ring-1 ring-[var(--c-line)]"
          }`}
          onClick={() => setShowAllCandidates(true)}
          type="button"
        >
          전체 종목
        </button>
      </div> */}

      {error ? (
        <p className="text-xs font-semibold text-[var(--c-up)]">{error}</p>
      ) : null}

      <p className="text-xs font-medium leading-5 text-[var(--c-fg-3)]">
        시가총액 상위 200종목 중에서 최대 {WATCHLIST_LIMIT}개까지 담을 수
        있어요. 담아둔 종목은 체결가가 바뀔 때마다 바로 반영돼요.
      </p>

      <div className="rounded-lg bg-[var(--c-surface)] px-4 ring-1 ring-[var(--c-line)]">
        {items.length === 0 && !pendingAdd ? (
          <EmptyState text="아직 관심종목이 없어요. 위에서 검색해서 추가해보세요." />
        ) : (
          <>
            {/* 새로 추가 중인 종목은 아직 items(서버 응답)에 없으니 맨 위에
                낙관적으로 스켈레톤 카드를 하나 끼워둠. refetch가 끝나서
                items에 실제로 들어오면(watchedTickers에 잡히면) 곧바로 숨겨서
                실제 카드랑 잠깐이라도 중복으로 안 보이게 함. */}
            {pendingAdd && !watchedTickers.has(pendingAdd.ticker) ? (
              <WatchlistRowSkeleton
                key={`pending-${pendingAdd.ticker}`}
                name={pendingAdd.name}
                ticker={pendingAdd.ticker}
              />
            ) : null}
            {items.map((item) => (
              <WatchlistRow
                busy={busyTicker === item.ticker}
                item={item}
                key={item.ticker}
                onRemove={removeTicker}
              />
            ))}
          </>
        )}
      </div>
    </section>
  );
}

// 추가 요청이 서버 왕복하는 동안 리스트 맨 위에 낙관적으로 보여주는 카드.
// 이름/코드는 이미 알고 있으니(후보 목록에서 눌렀으니까) 그대로 보여주고,
// 아직 없는 시세/등락률 자리만 회색 펄스로 채워서 "확인 중" 느낌을 줍니다.
function WatchlistRowSkeleton({
  name,
  ticker,
}: {
  name: string;
  ticker: string;
}) {
  return (
    <div className="flex items-center gap-1 border-b border-[var(--c-line)] py-3">
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-[16px] font-semibold leading-6 text-[var(--c-fg)]">
          {name}
        </h3>
        <p className="mt-0.5 text-[13px] text-[var(--c-fg-3)]">{ticker}</p>
        <div className="mt-2 h-3 w-24 animate-pulse rounded bg-[var(--c-fill)]" />
      </div>
      <div className="shrink-0 space-y-2 text-right">
        <div className="ml-auto h-4 w-16 animate-pulse rounded bg-[var(--c-line)]" />
        <div className="ml-auto h-3 w-10 animate-pulse rounded bg-[var(--c-fill)]" />
      </div>
    </div>
  );
}

function WatchlistRow({
  item,
  busy,
  onRemove,
}: {
  item: WatchlistItem;
  busy: boolean;
  onRemove: (ticker: string) => void;
}) {
  // 유니버스에 있는 종목이면 useLiveStock이 실시간 병합된 값을 줌 — 웹소켓
  // 푸시가 오면 이 컴포넌트도 자동으로 다시 렌더링됨.
  const stock = useLiveStock(item.ticker);

  // 삭제 버튼은 카드 안에 이름·시세와 나란히 두고, 평소엔 옅은 회색이다가
  // hover/press 때만 빨갛게 표시한다.
  if (!stock) {
    return (
      <div className="flex items-center justify-between gap-2 border-b border-[var(--c-line)] py-4">
        <p className="min-w-0 truncate text-sm text-[var(--c-fg-3)]">
          {item.name ?? item.ticker} · 시세 정보 없음
        </p>
        <DeleteWatchlistButton
          busy={busy}
          onClick={() => onRemove(item.ticker)}
        />
      </div>
    );
  }

  const score = screenerScore(stock);
  const pass = score >= SCREENER_PASS_THRESHOLD;

  return (
    <div className="flex items-center gap-1 border-b border-[var(--c-line)] py-3">
      <Link
        aria-disabled={busy}
        className={`min-w-0 flex-1 ${busy ? "pointer-events-none opacity-60" : ""}`}
        href={`/stock/${stock.ticker}`}
        // 삭제 요청이 나간 동안(busy)엔 카드를 눌러도 상세 화면으로 안 가게
        // 막습니다 — pointer-events-none만으로는 키보드/스크린리더 접근이나
        // 혹시 남아있는 클릭 이벤트를 완전히 못 막을 수 있어서 onClick에서도
        // 한 번 더 막아둡니다.
        onClick={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <h3 className="truncate text-[16px] font-semibold leading-6 text-[var(--c-fg)]">
          {stock.name}
        </h3>
        <p className="mt-0.5 truncate text-[13px] text-[var(--c-fg-3)]">
          {stock.sector} · {stock.ticker}
        </p>
        <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[var(--c-fg-3)]">
          <ScoreMeter pass={pass} score={score} />
          <span className="sr-only">스크리너</span>
          <span className={pass ? "font-semibold text-[var(--c-fg)]" : undefined}>
            {score}/{SCREENER_TOTAL_RULES}
          </span>
          {stock.macdRebound ? <span>· 반등 기대</span> : null}
        </p>
      </Link>
      <div className="shrink-0 text-right">
        <p className="text-[15px] font-semibold tabular-nums text-[var(--c-fg)]">
          {formatKRW(stock.price)}
        </p>
        <ChangeRate chg={stock.chg} />
      </div>
      <DeleteWatchlistButton
        busy={busy}
        onClick={() => onRemove(item.ticker)}
      />
    </div>
  );
}

function DeleteWatchlistButton({
  busy,
  onClick,
}: {
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <button
      aria-label="관심종목에서 삭제"
      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--c-fg-4)] transition hover:bg-[var(--c-danger-bg)] hover:text-[var(--c-up)] active:scale-90 disabled:opacity-50"
      disabled={busy}
      onClick={onClick}
    >
      <X className="h-4 w-4" strokeWidth={2.5} />
    </button>
  );
}
