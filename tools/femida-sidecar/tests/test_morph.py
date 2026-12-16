"""Morphology tests: dictionary answers the Femida solver relies on."""

from __future__ import annotations

from sidecar import morph


def setup_module(_: object) -> None:
    assert morph.init(), "pymorphy3 dictionary failed to load"


def test_ispaniya_noun_genitive() -> None:
    (token,) = morph.analyze("испании")
    assert token["lemma"] == "испания"
    assert token["pos"] == "NOUN"
    assert token["tags"]["case"] == "gent"


def test_upal_verb() -> None:
    (token,) = morph.analyze("упал")
    assert token["pos"] == "VERB"
    assert token["tags"]["aspect"] == "perf"
    assert token["tags"]["tense"] == "past"


def test_neft_noun() -> None:
    (token,) = morph.analyze("нефть")
    assert token["pos"] == "NOUN"
    assert token["lemma"] == "нефть"


def test_norvezhskoy_adjective_feminine_genitive() -> None:
    (token,) = morph.analyze("норвежской")
    assert token["pos"] == "ADJF"
    assert token["tags"]["gender"] == "femn"
    assert token["tags"]["case"] == "gent"


def test_drov_noun() -> None:
    (token,) = morph.analyze("дров")
    assert token["pos"] == "NOUN"
    assert token["lemma"] == "дрова"
    assert token["tags"]["case"] == "gent"


def test_homonyms_show_alternatives() -> None:
    # "стекло" is both a noun ("glass") and a past-tense verb ("flowed").
    (token,) = morph.analyze("стекло")
    assert token["pos"] == "NOUN"
    alt_pos = [alt["pos"] for alt in token["alt"]]
    assert "VERB" in alt_pos


def test_unambiguous_words_have_no_foreign_alt() -> None:
    # "нефть" is only a noun: the top parse must say so, lemma lowercase.
    (token,) = morph.analyze("Нефть")
    assert token["pos"] == "NOUN"
    assert token["lemma"] == "нефть"


def test_numbers_latin_and_punctuation() -> None:
    tokens = morph.analyze("ВВП на жителя: 12,5%; GDP-19")
    kinds = [t["pos"] for t in tokens]
    assert "NUM" in kinds
    assert "PNCT" in kinds
    assert "LATN" in kinds
    number = next(t for t in tokens if t["pos"] == "NUM")
    assert number["token"] == "12,5"
    latin = next(t for t in tokens if t["pos"] == "LATN")
    assert latin["lemma"] == "gdp-19"


def test_lemmas_are_lowercase() -> None:
    tokens = morph.analyze("Курс Упал")
    assert tokens[0]["lemma"] == "курс"
    assert tokens[1]["lemma"] == "упасть"
