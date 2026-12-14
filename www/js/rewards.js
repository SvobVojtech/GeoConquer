var achievements = [
    {id: "first-cell", name: "First Steps", goal: 1, measure: "cells", icon: "flag", description: "Claim your first cell."},
    {id: "block-scout", name: "Block Scout", goal: 5, measure: "cells", icon: "locate", description: "Claim 5 different cells."},
    {id: "explorer", name: "Explorer", goal: 10, measure: "cells", icon: "map", description: "Claim 10 different cells."},
    {id: "territory-builder", name: "Territory Builder", goal: 25, measure: "cells", icon: "grid", description: "Claim 25 different cells."},
    {id: "trailblazer", name: "Trailblazer", goal: 50, measure: "cells", icon: "route", description: "Claim 50 different cells."},
    {id: "city-surveyor", name: "City Surveyor", goal: 100, measure: "cells", icon: "locate", description: "Claim 100 different cells."},
    {id: "conqueror", name: "Conqueror", goal: 250, measure: "cells", icon: "medal", description: "Claim 250 different cells."},
    {id: "straight-shot", name: "Straight Shot", goal: 3, measure: "line", icon: "arrow", description: "Claim 3 cells in a straight line."},
    {id: "long-stride", name: "Long Stride", goal: 7, measure: "line", icon: "route", description: "Claim 7 cells in a straight line."},
    {id: "four-corners", name: "Four Corners", goal: 4, measure: "square", icon: "grid", description: "Complete a 2 × 2 block."},
    {id: "local-legend", name: "Local Legend", goal: 5, measure: "cross", icon: "flag", description: "Complete Neighbourhood Explorer."},
    {id: "district-maker", name: "District Maker", goal: 9, measure: "district", icon: "grid", description: "Complete a 3 × 3 block."},
    {id: "diagonal-dash", name: "Diagonal Dash", goal: 4, measure: "diagonal", icon: "arrow", description: "Claim 4 cells along a diagonal."},
    {id: "city-spine", name: "City Spine", goal: 12, measure: "line", icon: "route", description: "Claim 12 cells in a straight line."},
    {id: "stronghold", name: "Stronghold", goal: 20, measure: "connected", icon: "flag", description: "Connect 20 cells along shared sides."},
    {id: "ring-road", name: "Ring Road", goal: 8, measure: "ring", icon: "grid", description: "Claim the 8 outer cells of a 3 × 3 block."},
    {id: "city-command", name: "City Command", goal: 150, measure: "cells", icon: "map", description: "Claim 150 different cells."},
    {id: "mapmaker", name: "Mapmaker", goal: 500, measure: "cells", icon: "map", description: "Claim 500 different cells."},
    {id: "atlas", name: "Atlas", goal: 1000, measure: "cells", icon: "medal", description: "Claim 1,000 different cells."}
];

function longestLineFrom(claims, cell, dc, dr, limit) {
    var length = 1;
    while (length < limit && claims[(cell.column + dc * length) + "_" + (cell.row + dr * length)] === true) {
        length++;
    }
    return length;
}

// A candidate block can have an empty corner: test each anchor around a claimed cell.
function bestBlock(claims, cells, width, ring) {
    var best = 0;
    var target = width * width - (ring ? 1 : 0);
    var visited = new Set();
    for (var cell of cells) {
        for (var left = cell.column - width + 1; left <= cell.column; left++) {
            for (var bottom = cell.row - width + 1; bottom <= cell.row; bottom++) {
                var key = left + "_" + bottom;
                if (visited.has(key)) { continue; }
                visited.add(key);
                var count = 0;
                for (var dx = 0; dx < width; dx++) {
                    for (var dy = 0; dy < width; dy++) {
                        if (ring && dx === 1 && dy === 1) { continue; }
                        if (claims[(left + dx) + "_" + (bottom + dy)] === true) { count++; }
                    }
                }
                if (count === target) { return count; }
                best = Math.max(best, count);
            }
        }
    }
    return best;
}

function largestConnectedTerritory(claims, cells) {
    var visited = new Set();
    var largest = 0;
    for (var cell of cells) {
        if (visited.has(cell.id)) { continue; }
        var pending = [cell];
        visited.add(cell.id);
        for (var index = 0; index < pending.length; index++) {
            // The same shared-side neighbours used by the cross mission.
            for (var neighbour of crossCells(pending[index]).slice(1)) {
                if (claims[neighbour.id] !== true || visited.has(neighbour.id)) { continue; }
                visited.add(neighbour.id);
                pending.push(neighbour);
                if (pending.length === 20) { return 20; }
            }
        }
        largest = Math.max(largest, pending.length);
    }
    return largest;
}

function rewardProgress(claims, cross) {
    var cells = Object.keys(claims).map(cellFromId);
    var line = 0;
    var diagonal = 0;
    for (var cell of cells) {
        if (line < 12) {
            line = Math.max(line, longestLineFrom(claims, cell, 1, 0, 12), longestLineFrom(claims, cell, 0, 1, 12));
        }
        if (diagonal < 4) {
            diagonal = Math.max(diagonal, longestLineFrom(claims, cell, 1, 1, 4), longestLineFrom(claims, cell, 1, -1, 4));
        }
        if (line === 12 && diagonal === 4) { break; }
    }
    return {
        cells: cells.length,
        line: line,
        diagonal: diagonal,
        connected: largestConnectedTerritory(claims, cells),
        square: bestBlock(claims, cells, 2),
        cross: cross.claimed,
        district: bestBlock(claims, cells, 3),
        ring: bestBlock(claims, cells, 3, true)
    };
}
