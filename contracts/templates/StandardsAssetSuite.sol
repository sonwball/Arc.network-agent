// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Compact ERC-style asset event surface for Arc developer experiments.
/// @dev This is intentionally minimal and dependency-free for public examples.
contract StandardsAssetSuite {
    address public immutable owner;
    string public name;
    string public symbol;
    uint256 public nextAssetId = 1;

    mapping(uint256 => address) public assetOwner;
    mapping(uint256 => string) public assetURI;

    event AssetMinted(uint256 indexed assetId, address indexed to, string uri);
    event AssetURIUpdated(uint256 indexed assetId, string uri);

    error NotOwner();
    error NotAssetOwner();

    constructor(string memory name_, string memory symbol_) {
        owner = msg.sender;
        name = name_;
        symbol = symbol_;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    function mint(address to, string calldata uri) external onlyOwner returns (uint256 assetId) {
        assetId = nextAssetId++;
        assetOwner[assetId] = to;
        assetURI[assetId] = uri;
        emit AssetMinted(assetId, to, uri);
    }

    function updateURI(uint256 assetId, string calldata uri) external {
        if (msg.sender != assetOwner[assetId]) revert NotAssetOwner();
        assetURI[assetId] = uri;
        emit AssetURIUpdated(assetId, uri);
    }
}
