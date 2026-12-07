namespace IndexInvestment.Core;

/// <summary>
/// Commission-aware greedy allocator. Given per-ticker target *stock*
/// values (RUB) and a cash budget, it buys whole lots so as to
/// minimize the L1 weight error:
///
///   1. start from the floor number of lots per ticker,
///   2. greedily add one lot at a time to whichever ticker reduces the
///      L1 error the most (at most n+1 lots — one per ticker, plus one
///      safety iteration, mirroring the original implementation),
///   3. optionally spend the remaining cash even at a slight error cost,
///      gated by <see cref="MaxPhase2L1IncreasePp"/>.
///
/// Phase 2 (the "spend the leftover" step) is disabled when
/// <c>spendLeftover</c> is false. When enabled, a leftover lot is bought
/// only if it increases the half-sum L1 weight error of the final
/// portfolio (current holdings + bought vs the index weights — the same
/// convention as the dashboard's post-trade L1 error) by at most
/// <see cref="MaxPhase2L1IncreasePp"/> percentage points — slightly more
/// punishment for deviation from the index than blind spending.
///
/// Ported 1:1 from the Python dca.allocate(); the numerics are the
/// same (same tolerances, same first-max tie-breaking).
/// </summary>
public static class Allocator
{
    /// <summary>
    /// Max allowed increase (percentage points) of the half-sum L1 weight
    /// error per phase-2 (leftover) lot. Roughly: a leftover lot may be
    /// about 0.25% of the post-buy portfolio value.
    /// </summary>
    public const double MaxPhase2L1IncreasePp = 0.25;

    public sealed record Result(
        long[] BuyLots,
        long[] BuyShares,
        double[] BuyValue,
        double[] BuyComm,
        double[] BuyCost,
        double LeftoverCash);

    public static Result Allocate(
        double[] prices,
        long[] lots,
        double[] targetValues,
        double investableCash,
        double commission,
        bool spendLeftover = true,
        double[]? currentValues = null,   // null → no current holdings
        double[]? targetWeights = null)   // null → target-increment weights
    {
        var n = prices.Length;
        var lotPrice = new double[n];
        var lotCost = new double[n];
        for (var i = 0; i < n; i++)
        {
            lotPrice[i] = prices[i] * lots[i];
            lotCost[i] = lotPrice[i] * (1.0 + commission);
        }

        // --- start from floor ---
        var numLots = new long[n];
        var cash = investableCash * (1 + commission);
        for (var i = 0; i < n; i++)
        {
            numLots[i] = (long)Math.Floor(targetValues[i] / lotPrice[i]);
            cash -= numLots[i] * lotCost[i];
        }

        // --- phase 1: greedy, add 1 lot at a time to reduce L1 error ---
        for (var iter = 0; iter <= n; iter++)
        {
            var best = -1;
            var bestScore = double.NegativeInfinity;
            for (var i = 0; i < n; i++)
            {
                var cur = numLots[i] * lotPrice[i];
                var gain = Math.Abs(cur - targetValues[i])
                          - Math.Abs(cur + lotPrice[i] - targetValues[i]);
                var score = lotCost[i] <= cash + 1e-6 ? gain : double.NegativeInfinity;
                if (score > bestScore) { bestScore = score; best = i; }
            }
            if (best < 0 || bestScore <= 1e-9) break;
            numLots[best]++;
            cash -= lotCost[best];
        }

        // --- phase 2: spend remaining cash even at slight error cost,
        //     each lot gated by the L1-increase tolerance (skipped
        //     entirely when spendLeftover is false) ---
        if (spendLeftover)
        {
            // Weights used for the L1 gate: the final portfolio (current
            // holdings + everything bought so far) vs the index weights.
            // Fallbacks: no current holdings; target-increment weights
            // proportional to the targets.
            var curValue = currentValues is { } cv && cv.Length == n ? cv : new double[n];
            double[] tWeights;
            if (targetWeights is { } tw && tw.Length == n && tw.Sum() > 0)
            {
                tWeights = tw;
            }
            else
            {
                var tSum = targetValues.Sum();
                tWeights = new double[n];
                for (var i = 0; i < n; i++)
                    tWeights[i] = tSum > 0 ? targetValues[i] / tSum : 0.0;
            }

            var minLotCost = lotCost.Min();
            while (cash + 1e-6 >= minLotCost)
            {
                var best = -1;
                var bestIncrease = double.PositiveInfinity;
                for (var i = 0; i < n; i++)
                {
                    if (lotCost[i] > cash + 1e-6) continue;
                    var increase = L1IncreasePp(numLots, lotPrice, curValue, tWeights, i);
                    if (increase <= MaxPhase2L1IncreasePp + 1e-9 && increase < bestIncrease)
                    {
                        bestIncrease = increase;
                        best = i;
                    }
                }
                if (best < 0) break;   // nothing affordable within the tolerance
                numLots[best]++;
                cash -= lotCost[best];
            }
        }

        var buyShares = new long[n];
        var buyValue = new double[n];
        var buyComm = new double[n];
        var buyCost = new double[n];
        for (var i = 0; i < n; i++)
        {
            buyShares[i] = numLots[i] * lots[i];
            buyValue[i] = buyShares[i] * prices[i];
            buyComm[i] = buyValue[i] * commission;
            buyCost[i] = buyValue[i] + buyComm[i];
        }
        return new Result(numLots, buyShares, buyValue, buyComm, buyCost, cash);
    }

    /// <summary>
    /// The increase (percentage points) of the half-sum L1 weight error
    /// when one lot of ticker <c>i</c> is bought on top of the current
    /// allocation — final-portfolio weights (current holdings + bought,
    /// including the total-value shift) vs the index weights, the same
    /// convention as the dashboard's post-trade L1 error.
    /// </summary>
    private static double L1IncreasePp(long[] numLots, double[] lotPrice, double[] curValue,
        double[] targetWeights, int i)
    {
        var n = numLots.Length;
        var postTotal = 0.0;
        var value = new double[n];
        for (var k = 0; k < n; k++)
        {
            value[k] = curValue[k] + numLots[k] * lotPrice[k];
            postTotal += value[k];
        }

        var baseL1 = 0.0;
        var hypL1 = 0.0;
        for (var k = 0; k < n; k++)
        {
            var w = postTotal > 0 ? value[k] / postTotal * 100 : 0.0;
            baseL1 += Math.Abs(w - targetWeights[k] * 100);
            var v = value[k] + (k == i ? lotPrice[i] : 0.0);
            var hw = postTotal + lotPrice[i] > 0 ? v / (postTotal + lotPrice[i]) * 100 : 0.0;
            hypL1 += Math.Abs(hw - targetWeights[k] * 100);
        }
        return (hypL1 - baseL1) / 2;
    }
}
