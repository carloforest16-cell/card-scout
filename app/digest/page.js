import "../cinematic.css";
import "./digest.css";

import DigestClient from "./DigestClient";

export const metadata = {
  title: "Digest quotidien",
  description: "Chaque matin à 8h : la meilleure enchère du jour, les 2 meilleurs deals et le joueur du jour. Un courriel court.",
};

export default function DigestPage() {
  return <DigestClient />;
}
