import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { listPosts } from '@/lib/references';
import { readViewer } from '@/lib/session';
import { PostsList } from './posts-list';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Посты' };

/**
 * Posts, at last, without a developer. `GET/POST/PATCH /posts` have existed since the capacity-pool
 * work (#93); nothing in the product ever called POST or PATCH — every post on the live studio came
 * from the seed script, and adding an eighth «Мойка 3» meant asking a developer to run one.
 *
 * OWNER/ADMIN, matching `/posts` on the API — the same gate as «Услуги»: a master fills posts, he does
 * not found or rename them.
 */
export default async function PostsPage() {
  const viewer = await readViewer();
  if (viewer?.role !== 'OWNER' && viewer?.role !== 'ADMIN') redirect('/today');

  const posts = await listPosts();

  return (
    <main className="work">
      <header className="workh">
        <div>
          <h1>Посты</h1>
          {/* Says the one rule an admin needs before touching a pool that the calendar already counts
              against: capacity is not a setting, it is the number of posts switched on right now. */}
          <div className="faint">
            Ёмкость пула — число включённых постов одного типа: столько машин этого типа студия берёт
            одновременно. Пост нельзя выключить или сменить ему тип, пока на нём стоят будущие записи —
            система откажет и скажет, что делать.
          </div>
        </div>
      </header>

      <PostsList posts={posts} />
    </main>
  );
}
