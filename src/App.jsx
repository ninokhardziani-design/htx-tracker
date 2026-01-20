
import { useState, useEffect } from 'react'
import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import './App.css'

function App() {
  const [currencies, setCurrencies] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [marketData, setMarketData] = useState({})
  const [loadingMarket, setLoadingMarket] = useState(false)

  useEffect(() => {
    const fetchCurrencies = async () => {
      try {
        // Try to fetch from HTX API via proxy
        const response = await fetch('/api/v2/reference/currencies')

        if (!response.ok) {
          throw new Error(`HTTP error! Status: ${response.status}`)
        }

        const result = await response.json()

        if (result.code === 200 && result.data) {
          setCurrencies(result.data)
          fetchCoinGeckoData(result.data)
        } else {
          throw new Error('Invalid data format received from API')
        }
      } catch (err) {
        console.error("Error fetching data:", err)
        setError(err.message)
      } finally {
        setLoading(false)
      }
    }

    fetchCurrencies()
  }, [])

  const fetchCoinGeckoData = async (htxCurrencies) => {
    setLoadingMarket(true)
    try {
      const listResp = await fetch('/cg/coins/list');
      if (!listResp.ok) throw new Error('Failed to fetch coin list');
      const coinList = await listResp.json();

      const symbolToId = {};
      coinList.forEach(c => {
        const sym = c.symbol.toLowerCase();
        if (!symbolToId[sym]) symbolToId[sym] = c.id;
      });

      const ids = new Set();
      htxCurrencies.forEach(c => {
        const sym = c.currency.toLowerCase();
        if (symbolToId[sym]) ids.add(symbolToId[sym]);
      });

      const idArray = Array.from(ids);
      const chunkSize = 250;
      let allMarketData = [];

      for (let i = 0; i < idArray.length; i += chunkSize) {
        const chunk = idArray.slice(i, i + chunkSize);
        const marketsUrl = `/cg/coins/markets?vs_currency=usd&ids=${chunk.join(',')}&order=market_cap_desc&per_page=250&page=1&sparkline=false`;

        try {
          const marketResp = await fetch(marketsUrl);
          if (marketResp.ok) {
            const data = await marketResp.json();
            allMarketData = [...allMarketData, ...data];
          }
        } catch (e) {
          console.error("Error fetching batch", i, e);
        }
        if (i + chunkSize < idArray.length) {
          await new Promise(r => setTimeout(r, 1100));
        }
      }

      const marketMap = {};
      allMarketData.forEach(m => {
        marketMap[m.symbol.toLowerCase()] = {
          cap: m.market_cap,
          vol: m.total_volume,
          price: m.current_price
        };
      });

      setMarketData(marketMap);

    } catch (err) {
      console.warn("CoinGecko fetch error:", err);
    } finally {
      setLoadingMarket(false);
    }
  };

  const ALLOWED_NETWORKS = ['ERC20', 'BEP20', 'TRC20']

  const filteredCurrencies = currencies
    .map(currency => {
      // First, filter the chains for this currency
      const validChains = currency.chains.filter(chain => {
        const name = (chain.displayName || chain.chain || '').toUpperCase();
        return ALLOWED_NETWORKS.some(net => name.includes(net));
      });

      // Merge market data
      const market = marketData[currency.currency.toLowerCase()] || {};

      // Return a new object with the filtered chains and market info
      return {
        ...currency,
        chains: validChains,
        marketCap: market.cap || 0,
        volume24h: market.vol || 0,
        price: market.price || 0
      };
    })
    .filter(currency => {
      // Only keep currencies that have at least one valid chain
      if (currency.chains.length === 0) return false;

      // Apply search filter on top
      const term = searchTerm.toLowerCase()
      const matchName = currency.currency.toLowerCase().includes(term)
      // Check if any of the valid chains match the search term
      const matchChain = currency.chains.some(chain =>
        chain.chain.toLowerCase().includes(term) ||
        chain.displayName.toLowerCase().includes(term)
      )
      return matchName || matchChain
    })
    .sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0))


  const handleExport = (format) => {
    // Flatten data logic
    const exportData = [];
    filteredCurrencies.forEach(currency => {
      currency.chains.forEach(chain => {
        exportData.push({
          Token: currency.currency.toUpperCase(),
          Network: chain.displayName || chain.chain,
          MarketCap: currency.marketCap,
          Volume24h: currency.volume24h,
          Price: currency.price,
          DepositStatus: chain.depositStatus,
          WithdrawStatus: chain.withdrawStatus,
          WithdrawFee: chain.transactFeeWithdraw,
          MinWithdraw: chain.minWithdrawAmt
        });
      });
    });

    if (format === 'csv') {
      // Simple CSV generation
      const worksheet = XLSX.utils.json_to_sheet(exportData);
      const csvOutput = XLSX.utils.sheet_to_csv(worksheet);
      const blob = new Blob([csvOutput], { type: 'text/csv;charset=utf-8' });
      saveAs(blob, 'htx_tokens.csv');
    } else {
      // Excel generation
      const worksheet = XLSX.utils.json_to_sheet(exportData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Tokens");
      const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([excelBuffer], { type: 'application/octet-stream' });
      saveAs(blob, 'htx_tokens.xlsx');
    }
  }

  if (loading) return <div className="loading">Loading tokens and networks...</div>
  if (error) return <div className="error">Error: {error}. <br />Try checking your connection or CORS settings.</div>

  const formatCurrency = (val) => {
    if (!val) return '-';
    return '$' + val.toLocaleString();
  }

  return (
    <div className="container">
      <header className="header">
        <h1 className="title">HTX Token Tracker</h1>
        <p className="subtitle">Supported tokens and withdrawal networks</p>
        <div style={{ color: '#94a3b8', fontSize: '0.9rem', marginTop: '0.5rem' }}>
          Showing {filteredCurrencies.length} tokens compatible with ERC20, BEP20, or TRC20
          {loadingMarket && <span style={{ color: '#60a5fa', marginLeft: '10px' }}> (Fetching market data...)</span>}
        </div>
      </header>

      <div className="search-container">
        <input
          type="text"
          placeholder="Search by token (e.g., USDT) or network (e.g., TRC20)..."
          className="search-input"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        <div style={{ display: 'flex', gap: '10px', marginLeft: '1rem' }}>
          <button onClick={() => handleExport('csv')} className="btn-export">Export CSV</button>
          <button onClick={() => handleExport('xlsx')} className="btn-export">Export Excel</button>
        </div>
      </div>

      <table className="currency-table">
        <thead>
          <tr>
            <th style={{ width: '20%' }}>Token</th>
            <th style={{ width: '15%' }}>Price</th>
            <th style={{ width: '15%' }}>24h Vol</th>
            <th style={{ width: '15%' }}>Market Cap</th>
            <th>Supported Networks</th>
          </tr>
        </thead>
        <tbody>
          {filteredCurrencies.map((item, index) => (
            <tr key={`${item.currency}-${index}`}>
              <td>
                <div className="currency-cell">
                  <img
                    src={`https://crypto-icons.icons8.com/color/96/${item.currency.toLowerCase()}.png`}
                    alt={item.currency}
                    className="currency-icon"
                    onError={(e) => { e.target.style.display = 'none' }}
                  />
                  {item.currency.toUpperCase()}
                </div>
              </td>
              <td style={{ fontWeight: 600 }}>{item.price > 0 ? '$' + item.price : '-'}</td>
              <td style={{ opacity: 0.8 }}>{formatCurrency(item.volume24h)}</td>
              <td style={{ opacity: 0.8 }}>{formatCurrency(item.marketCap)}</td>
              <td>
                <div className="network-list">
                  {item.chains.map((chain, chainIndex) => {
                    const isSuspended = chain.withdrawStatus !== 'allowed' && chain.depositStatus !== 'allowed';
                    const title = `Withdraw: ${chain.withdrawStatus} | Fee: ${chain.transactFeeWithdraw} | Min: ${chain.minWithdrawAmt}`;

                    return (
                      <div
                        className={`network-chip ${isSuspended ? 'status-suspended' : ''}`}
                        key={`${chain.chain}-${chainIndex}`}
                        title={title}
                      >
                        {chain.displayName || chain.chain}
                      </div>
                    )
                  })}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {filteredCurrencies.length === 0 && !loading && (
        <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '2rem' }}>
          No results found for "{searchTerm}"
        </div>
      )}
    </div>
  )
}

export default App
