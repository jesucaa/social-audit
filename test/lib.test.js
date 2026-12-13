import assert from 'node:assert/strict';
import test from 'node:test';
import {
    computeFollowing,
    matchesButtonLabel,
    normalizeButtonText,
    parseArgs,
    parseUsers,
    selectSourceList,
    selectUsers,
    validateLimit,
} from '../src/lib.js';

test('computeFollowing marca quién no te sigue y deduplica', () => {
    const followers = [{ id: '1', username: 'ana' }, { id: '2', username: 'beto' }];
    const following = [
        { id: '1', username: 'ana' },
        { id: '3', username: 'carlos' },
        { id: '3', username: 'carlos' }, // duplicado de paginación
        { id: '4' }, // sin username: se descarta
    ];
    const data = computeFollowing(followers, following);
    assert.equal(data.followers_count, 2);
    assert.equal(data.following_count, 2);
    assert.deepEqual(data.unfollowers.map((u) => u.username), ['carlos']);
});

test('parseArgs acepta banderas y rechaza desconocidas', () => {
    assert.deepEqual(
        parseArgs(['--only-non-followers', '--limit=15', '--dry-run', '--headless']),
        {
            limit: 15,
            onlyNonFollowers: true,
            dryRun: true,
            headless: true,
            list: false,
            users: [],
        }
    );
    assert.throws(() => parseArgs(['--nope']), /no reconocido/);
});

test('parseUsers normaliza @, mayúsculas y duplicados', () => {
    assert.deepEqual(parseUsers('@Ana, beto,ANA'), ['ana', 'beto']);
    assert.deepEqual(parseArgs(['--users=ana,beto', '--list']).users, ['ana', 'beto']);
    assert.equal(parseArgs(['--list']).list, true);
    assert.throws(() => parseUsers(''), /--users/);
    assert.throws(() => parseArgs(['--users']), /--users/);
});

test('--users acepta espacio después de la coma', () => {
    // La terminal separa por espacios: "ana, beto" llega en dos pedazos.
    // Ambas formas deben dar el mismo resultado y no comerse las
    // banderas que siguen, como --dry-run.
    const sinEspacio = parseArgs(['--users', 'ana,beto', '--dry-run']);
    const conEspacio = parseArgs(['--users', 'ana,', 'beto', '--dry-run']);
    const soloEspacios = parseArgs(['--users', 'ana', 'beto', '--dry-run']);
    const conIgualYEspacio = parseArgs(['--users=ana,', 'beto', '--dry-run']);
    for (const args of [sinEspacio, conEspacio, soloEspacios, conIgualYEspacio]) {
        assert.deepEqual(args.users, ['ana', 'beto']);
        assert.equal(args.dryRun, true);
    }
    // Varios usuarios con espacios y @ también funcionan.
    assert.deepEqual(
        parseArgs(['--users', '@ana,', 'beto,', 'carlos', '--list']).users,
        ['ana', 'beto', 'carlos']
    );
});

test('selectUsers elige por nombre y reporta los que faltan', () => {
    const candidates = [
        { username: 'ana', follows_viewer: false },
        { username: 'Beto', follows_viewer: false },
        { username: 'carlos', follows_viewer: false },
    ];
    const { queue, missing } = selectUsers(candidates, ['carlos', 'beto', 'nadie']);
    assert.deepEqual(
        queue.map((u) => u.username),
        ['carlos', 'Beto']
    );
    assert.deepEqual(missing, ['nadie']);
});

test('matchesButtonLabel revisa texto visible y aria-label', () => {
    const following = /^(Siguiendo|Following|Solicitado|Requested)$/i;
    // Texto visible normal, con espacios y saltos de línea de sobra.
    assert.equal(matchesButtonLabel('  Siguiendo\n', '', following), true);
    // Texto vacío pero nombre en el aria-label.
    assert.equal(matchesButtonLabel('', 'Following', following), true);
    // "Seguir" no debe confundirse con "Siguiendo".
    assert.equal(matchesButtonLabel('Seguir', 'Seguir', following), false);
    assert.equal(normalizeButtonText('  Dejar   de\nseguir '), 'Dejar de seguir');
});

test('validateLimit y selectSourceList', () => {
    assert.throws(() => validateLimit(999, 10), /Límite excedido/);
    assert.throws(() => validateLimit(-1, 10), /entero/);

    const parsed = {
        following_count: 2,
        following: [
            { username: 'ana', follows_viewer: true },
            { username: 'carlos', follows_viewer: false },
        ],
        unfollowers: [{ username: 'carlos', follows_viewer: false }],
    };
    assert.equal(selectSourceList(parsed, true).candidates.length, 1);
    assert.equal(selectSourceList(parsed, false).candidates.length, 2);
    assert.throws(() => selectSourceList({}, true), /no reconocida/);
});
