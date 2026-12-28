// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721URIStorage} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import {ERC2981} from "@openzeppelin/contracts/token/common/ERC2981.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract DotOneNFT is ERC721, ERC721URIStorage, ERC2981, Ownable {
    uint256 private _nextTokenId;

    constructor(
        string memory name_,
        string memory symbol_,
        address initialOwner,
        address defaultRoyaltyReceiver,
        uint96 defaultRoyaltyBps
    ) ERC721(name_, symbol_) Ownable(initialOwner) {
        require(initialOwner != address(0), "Invalid owner");
        require(defaultRoyaltyBps <= 10_000, "Royalty too high");
        if (defaultRoyaltyReceiver != address(0) && defaultRoyaltyBps > 0) {
            _setDefaultRoyalty(defaultRoyaltyReceiver, defaultRoyaltyBps);
        }
    }

    function mint(
        address to,
        string calldata uri,
        address royaltyReceiver,
        uint96 royaltyBps
    ) external returns (uint256 tokenId) {
        require(to != address(0), "Invalid recipient");
        require(bytes(uri).length > 0, "Empty token URI");
        require(royaltyBps <= 10_000, "Royalty too high");
        require(royaltyReceiver != address(0) || royaltyBps == 0, "Invalid royalty receiver");
        tokenId = ++_nextTokenId;
        _safeMint(to, tokenId);
        _setTokenURI(tokenId, uri);

        if (royaltyReceiver != address(0)) {
            _setTokenRoyalty(tokenId, royaltyReceiver, royaltyBps);
        }
    }

    function setDefaultRoyalty(address receiver, uint96 feeNumerator) external onlyOwner {
        require(receiver != address(0), "Invalid royalty receiver");
        require(feeNumerator <= 10_000, "Royalty too high");
        _setDefaultRoyalty(receiver, feeNumerator);
    }

    function tokenURI(uint256 tokenId)
        public
        view
        override(ERC721, ERC721URIStorage)
        returns (string memory)
    {
        return super.tokenURI(tokenId);
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721, ERC721URIStorage, ERC2981)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}
