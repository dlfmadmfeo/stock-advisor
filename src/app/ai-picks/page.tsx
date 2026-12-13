import { AppShell, BackTopBar } from "@/components/mobile-screens";
import Link from "next/link";
import { AiPicksContent } from "@/components/ai-picks-content";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import type { AiPick } from "@/lib/ai-picks";

// "AI 추천" 탭. 탭은 누구나 볼 수 있지만 현재는 관리자(User.isAdmin)만 사용할 수 있고,
// 권한이 없으면 리다이렉트 없이 이 화면에서 안내만 보여준다.
export default async function AiPicksPage() {
  const user = await getSessionUser();
  const hasAccess = user?.isAdmin ?? false;

  // 관리자일 때만 캐시된 마지막 결과(AiPickBatch, id=1 싱글턴)를 미리
  // 읽어와서 화면 진입과 동시에 보여줍니다 — "다시 생성하기"를 눌러야만
  // 실제 Claude 호출이 일어나요(ai-picks-content.tsx 참고).
  const batch = hasAccess ? await prisma.aiPickBatch.findUnique({ where: { id: 1 } }) : null;

  return (
    <AppShell>
      <BackTopBar title="AI 추천" />
      <section className="px-5 pb-8 pt-3 lg:max-w-[640px] lg:px-8">
        {hasAccess ? (
          <AiPicksContent
            initialGeneratedAt={batch?.generatedAt.toISOString() ?? null}
            initialPicks={(batch?.payload as AiPick[] | undefined) ?? null}
          />
        ) : (
          // 일반 계정은 "관리자만"이라는 내부 사정 대신 지금 쓸 수 없다는 사실과
          // 다음에 갈 곳(홈)을 알려줘요. 막다른 화면으로 두지 않기 위해서예요.
          <div className="py-16 text-center">
            <h2 className="text-[17px] font-bold text-[var(--c-fg)]">
              아직 열리지 않은 기능이에요
            </h2>
            <p className="mt-2 text-sm text-[var(--c-fg-3)]">
              AI 추천은 일부 계정에서만 쓸 수 있어요.
            </p>
            <Link
              className="mt-6 inline-flex h-11 items-center rounded-md border border-[var(--c-line-strong)] px-5 text-[15px] font-semibold text-[var(--c-fg)] active:bg-[var(--c-fill)]"
              href="/notifications"
            >
              홈으로 가기
            </Link>
          </div>
        )}
      </section>
    </AppShell>
  );
}
