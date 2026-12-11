"""Reciprocal rank fusion, the choice of language editions, and the relevance threshold. No database."""
import unittest

from rag.retrieval import RRF_K, detect_language, pick_documents, relevant, rrf


class Fusion(unittest.TestCase):
    def test_score_is_the_sum_of_reciprocal_ranks(self):
        fused = dict(rrf([["a", "b"], ["b", "c"]], k=60))
        self.assertAlmostEqual(fused["a"], 1 / 61)
        self.assertAlmostEqual(fused["b"], 1 / 62 + 1 / 61)
        self.assertAlmostEqual(fused["c"], 1 / 62)

    def test_an_item_in_both_rankings_beats_the_top_of_one(self):
        order = [i for i, _ in rrf([["a", "b", "c"], ["d", "b", "e"]])]
        self.assertEqual(order[0], "b")

    def test_order_is_best_first(self):
        fused = rrf([["a", "b", "c", "d"], ["c", "a", "e"]])
        scores = [s for _, s in fused]
        self.assertEqual(scores, sorted(scores, reverse=True))
        self.assertEqual(fused[0][0], "a")                       # ranks 1 and 2 beat ranks 3 and 1

    def test_one_ranking_keeps_its_order(self):
        self.assertEqual([i for i, _ in rrf([["x", "y", "z"], []])], ["x", "y", "z"])

    def test_empty(self):
        self.assertEqual(rrf([]), [])
        self.assertEqual(rrf([[], []]), [])

    def test_ties_keep_first_appearance(self):
        self.assertEqual([i for i, _ in rrf([["a"], ["b"]])], ["a", "b"])

    def test_a_repeated_id_counts_once_per_ranking(self):
        fused = dict(rrf([["a", "a", "b"]], k=60))
        self.assertAlmostEqual(fused["a"], 1 / 61)
        self.assertAlmostEqual(fused["b"], 1 / 63)

    def test_smaller_k_weights_the_top_more(self):
        low, high = dict(rrf([["a", "b"]], k=1)), dict(rrf([["a", "b"]], k=60))
        self.assertGreater(low["a"] / low["b"], high["a"] / high["b"])
        self.assertEqual(RRF_K, 60)


DOCS = [{"id": "kvg.de", "family": "kvg", "lang": "de"}, {"id": "kvg.fr", "family": "kvg", "lang": "fr"},
        {"id": "kvg.it", "family": "kvg", "lang": "it"}, {"id": "faq.de", "family": "faq", "lang": "de"},
        {"id": "alt.de", "family": "alt", "lang": "de"}, {"id": "alt.fr", "family": "alt", "lang": "fr"},
        {"id": "only.fr", "family": "only", "lang": "fr"}]


class Editions(unittest.TestCase):
    def test_question_language_first(self):
        self.assertEqual(pick_documents(DOCS, "fr"), ["alt.fr", "faq.de", "kvg.fr", "only.fr"])

    def test_falls_back_to_german_then_french(self):
        self.assertEqual(pick_documents(DOCS, "it"), ["alt.de", "faq.de", "kvg.it", "only.fr"])

    def test_one_document_per_family(self):
        picked = pick_documents(DOCS, "de")
        self.assertEqual(len(picked), len({d["family"] for d in DOCS}))


class Language(unittest.TestCase):
    def test_three_languages(self):
        self.assertEqual(detect_language("Darf ich das Arzneimittel in Teilmengen abgeben?"), "de")
        self.assertEqual(detect_language("Puis-je remettre une quantité partielle du médicament ?"), "fr")
        self.assertEqual(detect_language("Posso dispensare una quantità parziale del medicamento?"), "it")

    def test_undecided_is_german(self):
        self.assertEqual(detect_language("Amoxicillin 500 mg"), "de")


class Threshold(unittest.TestCase):
    def test_best_similarity_decides(self):
        hits = [{"similarity": 0.41}, {"similarity": None}, {"similarity": 0.62}]
        self.assertTrue(relevant(hits, min_similarity=0.6))
        self.assertFalse(relevant(hits, min_similarity=0.7))

    def test_the_answer_floor_is_lower_than_the_default_threshold(self):
        from rag.retrieval import ANSWER_FLOOR, MIN_SIMILARITY, above_floor
        self.assertEqual(MIN_SIMILARITY["me5-small"], 0.85)        # the resolver's search_guidance relies on it
        between = [{"similarity": (ANSWER_FLOOR["me5-small"] + MIN_SIMILARITY["me5-small"]) / 2}]
        self.assertTrue(above_floor(between, "me5-small"))
        self.assertFalse(relevant(between, "me5-small"))
        self.assertFalse(above_floor([{"similarity": 0.5}], "me5-small"))

    def test_no_vector_hit_is_not_relevant(self):
        self.assertFalse(relevant([{"similarity": None}], min_similarity=0.1))
        self.assertFalse(relevant([], min_similarity=0.1))


if __name__ == "__main__":
    unittest.main()
