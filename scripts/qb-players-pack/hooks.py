"""Hooks through which the modules in pieces/ change what the packer builds.
Every hook is optional. README.md describes them."""
import os, importlib
from types import SimpleNamespace

# Order in which pieces run: whole bodies first, detail levels last.
ORDER = ['body', 'jersey', 'pants', 'faces', 'skin', 'helmet', 'ends', 'gear', 'arms', 'builds', 'deform', 'numbers', 'cloth', 'grip', 'lod']
HERE = os.path.dirname(os.path.abspath(__file__))
_mods = None


def mods():
    global _mods
    if _mods is None:
        skip = set(filter(None, os.environ.get('SKIP', '').split(',')))
        only = set(filter(None, os.environ.get('PIECES', '').split(',')))
        _mods = [importlib.import_module('pieces.' + n) for n in ORDER if n not in skip and (not only or n in only)]
    return _mods


def has(name): return any(hasattr(m, name) for m in mods())


def call(name, *a):
    for m in mods():
        f = getattr(m, name, None)
        if f: f(*a)


def chain(name, v, *a):
    """Passes v through each piece's hook; a hook that returns None leaves v as it was."""
    for m in mods():
        f = getattr(m, name, None)
        if f:
            r = f(v, *a)
            if r is not None: v = r
    return v


def pair(name, A, B, c):
    for m in mods():
        f = getattr(m, name, None)
        if f:
            r = f(A, B, c)
            if r is not None: A, B = r
    return A, B


def first(name, *a):
    for m in mods():
        f = getattr(m, name, None)
        if f:
            r = f(*a)
            if r is not None: return r
    return None


def listed(name): return [x for m in mods() for x in getattr(m, name, [])]
def merged(name): return {k: v for m in mods() for k, v in getattr(m, name, {}).items()}
def most(name, d): return max([d] + [getattr(m, name, d) for m in mods()])
def ctx(**kw): return SimpleNamespace(**kw)


def data(piece, *rel):
    """Path of a file kept beside a piece, in pieces/<piece>_data/."""
    return os.path.join(HERE, 'pieces', piece + '_data', *rel)
