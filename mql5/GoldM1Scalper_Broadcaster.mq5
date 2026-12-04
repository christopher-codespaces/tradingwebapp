//+------------------------------------------------------------------+
//|                            GoldM1Scalper_Broadcaster_Demo.mq5    |
//|                                                                  |
//|  Minimal example EA showing exactly how to wire the broadcaster   |
//|  into GoldM1Scalper. Copy the four calls marked "INTEGRATION"     |
//|  into your existing EA — nothing else needs to change.            |
//|                                                                  |
//|  This demo is NOT the strategy. It places one test trade when     |
//|  you drag it onto a XAUUSD M1 chart, then manages it so you can    |
//|  watch signals reach the cloud. Use a DEMO account.               |
//+------------------------------------------------------------------+
#property copyright   "GoldPulse Cloud"
#property version     "1.00"
#property description "Demo EA: broadcasts GoldM1Scalper-style events to GoldPulse Cloud."

#include <GoldM1Scalper_Broadcaster.mqh>

input double InpDemoLots      = 0.01;   // Demo entry size
input double InpStopPoints    = 300;    // Initial stop distance (points)
input double InpTrailPoints   = 150;    // Trail distance (points) once in profit
input bool   InpPlaceTestTrade = true;  // Place one trade on start (demo only)

ulong  g_positionTicket = 0;
double g_entryPrice     = 0.0;
bool   g_breakevenSent  = false;

//+------------------------------------------------------------------+
int OnInit()
{
   if(!Broadcaster_Init())          // INTEGRATION 1
      return INIT_FAILED;

   if(InpPlaceTestTrade && !MQLInfoInteger(MQL_TESTER))
      PlaceDemoEntry();

   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   Broadcaster_Deinit();            // INTEGRATION 2
}

//+------------------------------------------------------------------+
//| Detect trades automatically (optional but recommended)            |
//+------------------------------------------------------------------+
void OnTradeTransaction(const MqlTradeTransaction &trans,
                        const MqlTradeRequest &request,
                        const MqlTradeResult &result)
{
   Broadcaster_OnTradeTransaction(trans);  // INTEGRATION 3
}

//+------------------------------------------------------------------+
//| Manual broadcasting + trailing while the position is open         |
//+------------------------------------------------------------------+
void OnTick()
{
   if(g_positionTicket == 0)
      return;

   if(!PositionSelectByTicket(g_positionTicket))
   {
      // Closed outside our control: tell the cloud so slaves close too.
      Broadcaster_Close(g_positionTicket, SymbolInfoDouble(_Symbol, SYMBOL_BID)); // INTEGRATION 4
      g_positionTicket = 0;
      return;
   }

   double sl       = PositionGetDouble(POSITION_SL);
   double open     = PositionGetDouble(POSITION_PRICE_OPEN);
   double bid      = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask      = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double point    = _Point;
   double trailGap = InpTrailPoints * point;
   double newSl    = sl;

   // Breakeven once price has travelled half the trail distance.
   if(!g_breakevenSent && bid - open > trailGap * 0.5)
   {
      newSl = open;
      if(SafeModify(newSl, PositionGetDouble(POSITION_TP)))
      {
         Broadcaster_Breakeven(g_positionTicket, newSl);
         g_breakevenSent = true;
      }
      return;
   }

   // Trail the stop behind price.
   if(bid - open > trailGap)
   {
      newSl = NormalizeDouble(bid - trailGap, _Digits);
      if(newSl > sl + point && SafeModify(newSl, PositionGetDouble(POSITION_TP)))
         Broadcaster_TrailSL(g_positionTicket, newSl);
   }

   // Keep the compiler honest about ask (used by the entry helper below).
   if(ask <= 0.0)
      Print("unexpected ask price");
}

//+------------------------------------------------------------------+
//| Helpers                                                           |
//+------------------------------------------------------------------+
bool SafeModify(const double sl, const double tp)
{
   MqlTradeRequest request;
   MqlTradeResult  result;
   ZeroMemory(request);
   ZeroMemory(result);

   request.action   = TRADE_ACTION_SLTP;
   request.position = g_positionTicket;
   request.symbol   = _Symbol;
   request.sl       = NormalizeDouble(sl, _Digits);
   request.tp       = NormalizeDouble(tp, _Digits);
   request.magic    = InpMagic;

   if(!OrderSend(request, result))
   {
      Print("[Demo] OrderSend failed, retcode=", result.retcode, " error=", GetLastError());
      return false;
   }
   return result.retcode == TRADE_RETCODE_DONE || result.retcode == TRADE_RETCODE_PLACED;
}

void PlaceDemoEntry()
{
   MqlTradeRequest request;
   MqlTradeResult  result;
   ZeroMemory(request);
   ZeroMemory(result);

   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double sl  = NormalizeDouble(ask - InpStopPoints * _Point, _Digits);
   double tp  = 0.0;

   request.action       = TRADE_ACTION_DEAL;
   request.symbol       = _Symbol;
   request.volume       = InpDemoLots;
   request.type         = ORDER_TYPE_BUY;
   request.price        = ask;
   request.sl           = sl;
   request.tp           = tp;
   request.deviation    = 20;
   request.magic        = InpMagic;
   request.type_filling = ORDER_FILLING_IOC;

   if(!OrderSend(request, result))
   {
      Print("[Demo] entry failed, retcode=", result.retcode, " error=", GetLastError());
      return;
   }

   g_positionTicket = result.order;
   g_entryPrice     = result.price > 0.0 ? result.price : ask;
   g_breakevenSent  = false;

   // Broadcast the entry explicitly (auto-detect would also catch it).
   Broadcaster_Entry(g_positionTicket, "BUY", g_entryPrice, sl, tp, InpDemoLots);
   Print("[Demo] entry broadcast, ticket=", g_positionTicket);
}
//+------------------------------------------------------------------+
