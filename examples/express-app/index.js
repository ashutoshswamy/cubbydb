// A page-view counter. Try: curl http://localhost:3000/views/home
import { CubbyDB } from "cubbydb";
import express from "express";

const db = new CubbyDB({ path: "./data/cubby.sqlite" });
const views = db.table("views");
const app = express();

app.get("/views", async (req, res) => {
  res.json(await views.list({ limit: 50, cursor: req.query.cursor?.toString() }));
});

app.get("/views/:page", async (req, res) => {
  // An array, because a page name may contain dots.
  res.json({ page: req.params.page, views: await views.add([req.params.page], 1) });
});

app.listen(3000, () => console.log("Listening on http://localhost:3000"));
