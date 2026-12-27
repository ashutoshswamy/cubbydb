// A Vercel function that counts visits. Set DATABASE_URL to a Postgres address.
import { RemoteDB } from "cubbydb";

// Outside the handler, so that warm calls reuse the connection.
const db = new RemoteDB({ url: process.env.DATABASE_URL, connections: 1 });

export async function GET() {
  return Response.json({ visits: await db.add("visits", 1) });
}
